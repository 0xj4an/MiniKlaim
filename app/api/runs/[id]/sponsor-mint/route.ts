import {
  FEE_NATIVE_ONLY_HEADER,
  FEE_SHORTFALL_HEADER,
} from "@/lib/onchain/sponsorHeaders";
import { and, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { Address } from "viem";
import { db } from "@/lib/db";
import { hexes, runs } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { parseChainKey } from "@/lib/onchain/chains";
import { BACKLOG_MIN_AGE_HOURS } from "@/lib/onchain/settleBacklog";
import {
  hexAllowanceFreesAt,
  playerCanPay,
  relayerFundsClaims,
  setMintStatus,
  sponsorClaimState,
  sponsorRunHexes,
} from "@/lib/onchain/sponsor";
import {
  RUN_TOKEN_HEADER,
  runTokenMatches,
  sponsorSentWaitMs,
} from "@/lib/onchain/sponsorRules";
import { addressesForPlayer } from "@/lib/players";
import { isRunHeld } from "@/lib/runs/runHolds";

const log = createLogger("api:runs:sponsor-mint");

export const dynamic = "force-dynamic";

// One sponsor attempt per run at a time (single-replica web service).
const inFlight = new Set<string>();

/**
 * Relayer-mint this run's hexes. The server decides, not the client:
 *   - the caller must hold the run token issued when the run started;
 *   - the run must be finished;
 *   - while the relayer holds at least `sponsorClaimsFloorCelo`, it pays
 *     every claim, so finishing a run costs the player nothing;
 *   - below that floor the old rule returns: a player who can pay their own
 *     claim (CELO or a fee stablecoin) is refused with 402 and the run is
 *     marked `sponsor_denied`, and the client falls back to their wallet;
 *   - the relayer mints at most the wallet's daily allowance.
 * A failure on our side marks the run `sponsor_failed`, which the retry cron
 * picks up. Nothing else is retried.
 *
 * Once the first tx is sent, the route waits at most sponsorSentWaitMs() for
 * the mint to finish. Past that it answers 202 { pending, txHash } and the
 * mint finishes in the background (B081): a long wait for the receipt is
 * where clients dropped the connection and showed an error for a claim that
 * was mined (#7008C187). The client then polls GET for the outcome.
 */
/** Start of the next UTC day, when the daily sponsor ceiling frees. */
function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const chainKey = parseChainKey(
    new URL(request.url).searchParams.get("chain"),
  );

  const [run] = await db
    .select({
      userAddress: runs.userAddress,
      endedAt: runs.endedAt,
      claimTokenHash: runs.claimTokenHash,
    })
    .from(runs)
    .where(eq(runs.id, id))
    .limit(1);
  if (!run) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }
  if (
    !runTokenMatches(run.claimTokenHash, request.headers.get(RUN_TOKEN_HEADER))
  ) {
    log.warn("sponsor refused: bad run token", { runId: id });
    return NextResponse.json({ error: "not your run" }, { status: 403 });
  }
  if (!run.endedAt) {
    return NextResponse.json({ error: "run not finished" }, { status: 409 });
  }
  if (inFlight.has(id)) {
    return NextResponse.json({ error: "already in progress" }, { status: 409 });
  }
  if (await isRunHeld(db, id)) {
    // On a Trust and Safety hold (B073): the relayer sends nothing. Read as
    // a deferred claim, so the client neither errors nor hands the bill to
    // the player; no autoMintAt, because nothing is promised. `held` lets the
    // client skip the "today's free claims are used" note and keep offering
    // the player's other runs.
    log.info("sponsor mint held", { runId: id });
    return NextResponse.json({ ok: true, minted: 0, capped: false, deferred: true, held: true, autoMintAt: null });
  }

  inFlight.add(id);
  let backgrounded = false;
  try {
    const player = run.userAddress as Address;
    const [{ pending }] = await db
      .select({ pending: sql<number>`count(*)::int` })
      .from(hexes)
      .where(and(eq(hexes.runId, id), isNull(hexes.mintedAt)));
    if (pending === 0) {
      return NextResponse.json({ ok: true, minted: 0 });
    }

    const shortfall = request.headers.get(FEE_SHORTFALL_HEADER) === "1";
  // Outside MiniPay a stablecoin balance cannot pay a fee, so it must
  // not count as the player being able to pay.
  const nativeOnly = request.headers.get(FEE_NATIVE_ONLY_HEADER) === "1";
    // Claiming a run is on the relayer while it has the funds for it, so the
    // finish screen can promise a free claim. Below the floor the old rule
    // returns on its own and players pay their own claims again.
    const funded = await relayerFundsClaims(chainKey);
    const pay =
      shortfall || funded
        ? { canPay: false as const }
        : await playerCanPay(player, pending, 0, chainKey, { nativeOnly });
    if (shortfall) {
      log.info("sponsoring after the player's own tx failed", {
        runId: id,
        player,
        pending,
      });
    }
    if (pay.canPay) {
      await setMintStatus(db, id, "sponsor_denied");
      log.warn("sponsor refused: player can pay", {
        runId: id,
        player,
        pending,
        via: pay.via,
      });
      return NextResponse.json(
        { error: "player can pay", reason: "player_can_pay", via: pay.via },
        { status: 402 },
      );
    }

    let markSent: (txHash: string) => void = () => {};
    const sent = new Promise<string>((resolve) => (markSent = resolve));
    const work = sponsorRunHexes(db, {
      runId: id,
      player,
      chainKey,
      onSent: (txHash) => markSent(txHash),
    });
    const first = await Promise.race([
      work.then((result) => ({ result })),
      sent.then(
        (txHash) =>
          new Promise<{ txHash: string }>((resolve) =>
            setTimeout(() => resolve({ txHash }), sponsorSentWaitMs()),
          ),
      ),
    ]);
    if (!("result" in first)) {
      backgrounded = true;
      log.info("sponsor tx sent, finishing in the background", {
        runId: id,
        txHash: first.txHash,
      });
      void work
        .then((result) => log.info("sponsor mint done after 202", { runId: id, ...result }))
        .catch(async (e: unknown) => {
          log.error("sponsor mint threw after 202", {
            runId: id,
            error: e instanceof Error ? e.message : String(e),
          });
          await setMintStatus(db, id, "sponsor_failed").catch(() => {});
        })
        .finally(() => inFlight.delete(id));
      return NextResponse.json(
        { ok: true, pending: true, txHash: first.txHash, minted: 0 },
        { status: 202 },
      );
    }
    const { result } = first;
    if (result.inFlight) {
      // Every block left is in a relayer tx already sent (an earlier claim
      // whose answer was lost): same answer as a slow mint, and the client
      // polls GET until it settles. Nothing is sent twice (B082).
      return NextResponse.json(
        { ok: true, pending: true, txHash: result.txHash, minted: 0 },
        { status: 202 },
      );
    }
    if (result.status === "sponsor_failed") {
      return NextResponse.json(
        {
          error: "mint failed",
          reason: result.error?.slice(0, 200) || "error",
          minted: result.minted,
        },
        { status: 503 },
      );
    }
    if (result.status === "sponsor_deferred") {
      // Over today's sponsor ceiling (B021). Not a 429: the client reads that
      // as "the player pays", and a deferred claim is never the player's
      // bill. The blocks stay theirs and the backlog mints them tomorrow.
      log.info("sponsor mint deferred", { runId: id, ...result });
      return NextResponse.json({
        ok: true,
        minted: result.minted,
        left: result.left,
        capped: false,
        deferred: true,
        txHash: result.txHash,
        // Deferred runs are minted by the backlog pass whatever their age,
        // as soon as the day's ceiling frees: from the next UTC midnight at
        // the earliest (oldest runs first, so it can take longer on a busy
        // day). The claim screen shows it instead of a bare "later".
        autoMintAt: nextUtcMidnight(new Date()).toISOString(),
      });
    }
    // Over the daily allowance: tell the client why, when the allowance
    // frees, and that the backlog pass puts these blocks on-chain by itself
    // a day after the run ended, so the claim screen can say so instead of
    // inviting taps that keep getting 429.
    const cap =
      result.status === "sponsor_capped"
        ? {
            freesAt: (
              await hexAllowanceFreesAt(db, await addressesForPlayer(player))
            )?.toISOString() ?? null,
            autoMintAt: new Date(run.endedAt.getTime() + BACKLOG_MIN_AGE_HOURS * 3_600_000).toISOString(),
          }
        : null;
    if (result.status === "sponsor_capped" && result.minted === 0) {
      return NextResponse.json(
        { error: "daily limit", reason: "daily_cap", left: result.left, ...cap },
        { status: 429 },
      );
    }
    log.info("sponsor mint done", { runId: id, ...result });
    return NextResponse.json({
      ok: true,
      minted: result.minted,
      left: result.left,
      capped: result.status === "sponsor_capped",
      ...(cap ?? {}),
      txHash: result.txHash,
    });
  } finally {
    if (!backgrounded) inFlight.delete(id);
  }
}

/**
 * Where this run's sponsored claim stands (B081): { unminted, mintStatus,
 * txHash }. unminted 0 means the claim is done. For a client whose POST
 * answered 202, 409 "already in progress", or never came back.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const [run] = await db
    .select({ claimTokenHash: runs.claimTokenHash })
    .from(runs)
    .where(eq(runs.id, id))
    .limit(1);
  if (!run) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }
  if (!runTokenMatches(run.claimTokenHash, request.headers.get(RUN_TOKEN_HEADER))) {
    return NextResponse.json({ error: "not your run" }, { status: 403 });
  }
  const state = await sponsorClaimState(db, id);
  return NextResponse.json({ ...state, inProgress: inFlight.has(id) || state.pendingTx !== null });
}
