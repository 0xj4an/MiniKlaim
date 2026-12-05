import * as Sentry from "@sentry/nextjs";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { type Address, getAddress } from "viem";
import { db } from "@/lib/db";
import { challenges } from "@/lib/db/schema";
import {
  enteredOnchain,
  findEntryTxOnchain,
  isRegisteredOnchain,
  readEntryFunds,
  sendEnterFor,
} from "@/lib/challenges/allowance";
import { missionRunsOf } from "@/lib/challenges/missionRuns";
import { missionsReachable, parseMissions } from "@/lib/challenges/missions";
import { challengeEntriesPaused } from "@/lib/challenges/paused";
import { playerTimeZone } from "@/lib/challenges/timeZone";
import { withLaggingNodeRetry } from "@/lib/challenges/recover";
import {
  checkEntryTx,
  challengeDepositAddress,
  type EntryReceipt,
  hasEntered,
  recordEntry,
} from "@/lib/challenges/server";
import { dropsPublicClient } from "@/lib/drops/claim";
import { dropsAddress } from "@/lib/drops/config";
import { createLogger } from "@/lib/logger";
import { isSignerConfigured } from "@/lib/onchain/signer";
import { addressesForPlayer } from "@/lib/players";

const log = createLogger("api:challenges:enter");

export const dynamic = "force-dynamic";

/** One entry in flight per player and challenge, so a double tap sends one tx. */
const inFlight = new Set<string>();

function fail(reason: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, reason, ...extra }, { status });
}

/**
 * Tap to enter: the relayer charges the entry fee from the player's allowance
 * with `enterFor` and pays the gas. The player approved the drops contract
 * once; nothing here asks the wallet for anything.
 *
 * 409 `needs-approval` / `no-funds` tell the card what to show; 409
 * `entered` means it is already done.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { address?: string; timeZone?: string };
  const raw = (body.address ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(raw)) return fail("invalid-address", 400);
  const player = getAddress(raw) as Address;
  // Before anything touches the chain or the relayer. The card hides its
  // button from the same flag, but an old tab or a direct call has to be
  // refused here, not in the UI. See lib/challenges/paused.
  if (challengeEntriesPaused()) return fail("entries-paused", 409);
  const contract = dropsAddress();
  if (!contract || !isSignerConfigured()) return fail("not-configured", 503);

  const [c] = await db
    .select()
    .from(challenges)
    .where(eq(challenges.id, id))
    .limit(1);
  if (!c) return fail("unknown-challenge", 404);
  const now = new Date();
  if (c.status !== "open" || now < c.opensAt || now > c.entryClosesAt)
    return fail("entries-closed", 409);

  const key = `${c.id}:${raw}`;
  if (inFlight.has(key)) return fail("in-flight", 409);
  inFlight.add(key);
  const tags = { flow: "challenge-enter", step: "relay", challenge: c.id };
  try {
    // One ticket per player: any linked wallet already in counts.
    const linked = await addressesForPlayer(raw);
    if (await hasEntered(db, c.id, linked.length ? linked : [raw]))
      return fail("entered", 409);
    // Entries stay open all week, but only for a player who can still meet
    // every mission before the close (lib/challenges/missions
    // `missionsReachable`). Checked before anything is charged. A failed read
    // lets the entry through: the card already warned with the same check.
    const missions = parseMissions(c.missions) ?? [];
    if (missions.some((m) => m.kind === "days")) {
      const wallets = linked.length ? linked : [raw];
      const runs = await missionRunsOf(db, wallets, c).catch(() => null);
      if (runs) {
        const reach = missionsReachable(missions, runs, now, c.closesAt, await playerTimeZone(body.timeZone, wallets));
        if (!reach.ok) return fail("out-of-time", 409, { need: reach.need, left: reach.left });
      }
    }
    if (!(await isRegisteredOnchain(contract, c))) {
      Sentry.captureMessage("Challenge not registered onchain", {
        level: "error",
        tags,
        fingerprint: ["challenge-not-registered", c.id],
      });
      return fail("not-registered", 503);
    }
    if (await enteredOnchain(contract, c, player)) {
      // The contract has the entry and we hold no row (checked above): the
      // player paid and an earlier request lost the receipt. Find the
      // transaction and record it now, instead of answering "entered" to
      // someone the app then shows as not in. See lib/challenges/recover.
      const deposit = challengeDepositAddress(c) ?? contract;
      const lost = await findEntryTxOnchain(contract, c, player).catch(() => null);
      const check = lost ? await checkEntryTx(c, lost, deposit) : null;
      if (lost && check && !("reason" in check)) {
        const outcome = await recordEntry(db, c, lost, check);
        log.warn("challenge entry recovered", { id: c.id, player: raw, txHash: lost, outcome });
        return NextResponse.json({ ok: true, outcome, txHash: lost, recovered: true });
      }
      Sentry.captureMessage("Challenge entry onchain but not recorded", {
        level: "error",
        tags,
        fingerprint: ["challenge-entry-unrecorded", c.id],
        extra: { player: raw, txHash: lost, reason: check && "reason" in check ? check.reason : "tx-not-found" },
      });
      return fail("entered", 409);
    }
    const fee = BigInt(c.entryAmount);
    const { allowance, balance } = await readEntryFunds(
      c.token as Address,
      player,
      contract,
    );
    if (balance < fee)
      return fail("no-funds", 409, { balance: balance.toString() });
    if (allowance < fee)
      return fail("needs-approval", 409, { allowance: allowance.toString() });

    const txHash = await sendEnterFor(c, player);
    // The transaction is sent: from here a node that is a block behind is a
    // reason to ask again, never to drop a paid entry (BlockNotFoundError,
    // 23 Nov 2026).
    log.warn("challenge enterFor sent", { id: c.id, player: raw, txHash });
    const receipt = await withLaggingNodeRetry(() =>
      dropsPublicClient().waitForTransactionReceipt({
        hash: txHash,
        timeout: 60_000,
      }),
    );
    if (receipt.status !== "success") {
      Sentry.captureMessage("Challenge enterFor reverted", {
        level: "error",
        tags,
        fingerprint: ["challenge-enterfor-reverted"],
        extra: { txHash, player: raw },
      });
      return fail("reverted", 502, { txHash });
    }
    const deposit = challengeDepositAddress(c) ?? contract;
    // The receipt in hand, not a second read: another node of the public RPC
    // may not have this transaction yet. viem types the logs of a waited
    // receipt without `topics`, which the node does send.
    const check = await checkEntryTx(
      c,
      txHash,
      deposit,
      receipt as unknown as EntryReceipt,
    );
    if ("reason" in check) {
      Sentry.captureMessage(
        `Challenge enterFor not readable: ${check.reason}`,
        {
          level: "error",
          tags,
          fingerprint: ["challenge-enterfor-unreadable", check.reason],
          extra: { txHash, player: raw },
        },
      );
      return fail(check.reason, 502, { txHash });
    }
    const outcome = await recordEntry(db, c, txHash, check);
    log.warn("challenge entry by allowance", {
      id: c.id,
      player: raw,
      txHash,
      outcome,
    });
    return NextResponse.json({ ok: true, outcome, txHash });
  } catch (e) {
    Sentry.captureException(e, {
      tags,
      fingerprint: ["challenge-enter-relay-error"],
      extra: { player: raw },
    });
    log.error("enter failed", {
      id,
      player: raw,
      error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
    });
    return fail("error", 502);
  } finally {
    inFlight.delete(key);
  }
}
