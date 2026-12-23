import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { Address } from "viem";
import { db } from "@/lib/db";
import { dropFinds } from "@/lib/db/schema";
import { approveAmount, readEntryFunds } from "@/lib/challenges/allowance";
import { challengeEntriesPaused } from "@/lib/challenges/paused";
import { qualifiedCount } from "@/lib/challenges/qualifiedCount";
import {
  challengeDepositAddress,
  currentChallenge,
  enteredAnyOther,
  hasEntered,
  previousChallenge,
  viewOf,
} from "@/lib/challenges/server";
import {
  DROP_TOKENS,
  dropsAddress,
  dropTokenByAddress,
} from "@/lib/drops/config";
import { missionRunsOf } from "@/lib/challenges/missionRuns";
import { missionProgress, missionsDone, missionsReachable, parseMissions } from "@/lib/challenges/missions";
import { completedWeek, countsForFreeTrack, nextFreeTier } from "@/lib/freeTrack/rules";
import { freeWeeksOf } from "@/lib/freeTrack/store";
import { playerTimeZone } from "@/lib/challenges/timeZone";
import { msFromEnv, TIMED_OUT, withDeadline } from "@/lib/deadline";
import { createLogger } from "@/lib/logger";
import {
  badgeProgress,
  eligibleFromStats,
} from "@/lib/onchain/badgeEligibility";
import { onchainBadgeIdsHeldOrThrow } from "@/lib/onchain/badges";
import { ownerNameMap } from "@/lib/ownerNames";
import { addressesForPlayer } from "@/lib/players";
import { displayBadgeStats } from "@/lib/onchain/displayBadgeStats";

type Result = { winners?: string[]; perWinner?: string } | null;

/** Where a winner's prize stands: not paid out yet, ready, sent, or in the wallet. */
async function prizeState(
  dropId: string | null,
  linked: string[],
): Promise<"unpaid" | "claimable" | "pending" | "claimed"> {
  if (!dropId) return "unpaid";
  const rows = await db
    .select({ claimTx: dropFinds.claimTx, claimedAt: dropFinds.claimedAt })
    .from(dropFinds)
    .where(and(eq(dropFinds.dropId, dropId), inArray(dropFinds.player, linked)));
  if (rows.length === 0) return "unpaid";
  if (rows.every((r) => r.claimedAt)) return "claimed";
  if (rows.some((r) => r.claimTx && !r.claimedAt)) return "pending";
  return "claimable";
}

const log = createLogger("api:challenges:current");

export const dynamic = "force-dynamic";

/**
 * The most this route holds a request (B084). On 22 Dec 2026 it took 72 s
 * (09:47Z) and 39 s (15:10Z), nearly all of it one badge-stats query. Past
 * this it answers 503 { challenge: null }, which the card treats as "nothing
 * to show", the same as an error.
 */
const routeBudgetMs = () => msFromEnv("CHALLENGE_ROUTE_BUDGET_MS", 10_000);
/**
 * The most one player read (badge stats, badges held onchain, entry funds)
 * may take. Past it that part is null, which the card already reads as
 * "unknown" and says nothing about, and the rest still answers.
 */
const partBudgetMs = () => msFromEnv("CHALLENGE_PART_BUDGET_MS", 6_000);

/** The work's value, or null when it fails or runs past the part budget. */
async function orNull<T>(work: Promise<T>, what: string): Promise<T | null> {
  const v = await withDeadline(work, partBudgetMs()).catch(() => null);
  if (v === TIMED_OUT) {
    log.warn("current challenge part over budget", { what, budgetMs: partBudgetMs() });
    return null;
  }
  return v;
}

/**
 * The challenge to show now, and with `?address=` where this player stands:
 * entered or not, which of its badges they hold onchain, and which they have
 * earned but not claimed (they only count once minted).
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const raw = params.get("address")?.toLowerCase() ?? "";
  const address = /^0x[a-f0-9]{40}$/.test(raw) ? raw : null;
  try {
    const t0 = Date.now();
    const answer = await withDeadline(build(params, address), routeBudgetMs());
    if (answer === TIMED_OUT) {
      log.warn("current challenge over budget", { budgetMs: routeBudgetMs(), player: !!address });
      return NextResponse.json(
        { challenge: null },
        { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "5" } },
      );
    }
    const ms = Date.now() - t0;
    if (ms > partBudgetMs()) log.warn("current challenge slow", { ms, player: !!address });
    return NextResponse.json(answer, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    log.error("current challenge failed", {
      error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
    });
    return NextResponse.json({ challenge: null }, { status: 500 });
  }
}

async function build(params: URLSearchParams, address: string | null): Promise<Record<string, unknown>> {
  const now = new Date();
  const c = await currentChallenge(db, now);
  if (!c) return { challenge: null };
  // Only a live challenge has a "previous" to show beside it; a closed one
  // shows its own result.
  const live = c.closesAt.getTime() > now.getTime();
  const prev = live ? await previousChallenge(db, now, c.id) : null;
  const [view, qualified, prevView] = await Promise.all([
    viewOf(db, c),
    qualifiedCount(db, c),
    prev ? viewOf(db, prev) : Promise.resolve(null),
  ]);
  const prevWinners = ((prev?.result as Result)?.winners ?? []).map((w) =>
    w.toLowerCase(),
  );
  const names = prevWinners.length
    ? await ownerNameMap(prevWinners).catch(() => new Map<string, string | null>())
    : new Map<string, string | null>();
  const spender = dropsAddress();
  const sym = dropTokenByAddress(c.token);
  const token = sym ? DROP_TOKENS[sym] : null;
  const body: Record<string, unknown> = {
    // `qualified`: entrants holding every badge right now; null if unknown.
    challenge: { ...view, qualified },
    deposit: challengeDepositAddress(c),
    spender,
    approveAmount: token ? approveAmount(token.decimals).toString() : null,
    entriesPaused: challengeEntriesPaused(),
    // Last week's result, for everyone: who won and how much.
    previous: prevView
      ? {
          ...prevView,
          winnerNames: prevWinners.map((a) => ({ address: a, name: names.get(a) ?? null })),
        }
      : null,
  };
  if (address) {
    const linked = await addressesForPlayer(address);
    // `heldKnown` false: the chain could not be read. The card then says
    // nothing about being in or out of the draw, instead of telling a
    // player who holds every badge that they are missing all of them.
    const [heldRead, stats] = await Promise.all([
      orNull(
        Promise.all(linked.map((w) => onchainBadgeIdsHeldOrThrow(w as Address))).then((lists) =>
          Array.from(new Set(lists.flat())),
        ),
        "held",
      ),
      orNull(displayBadgeStats(address as Address, linked), "stats"),
    ]);
    const eligible = stats ? eligibleFromStats(stats) : [];
    const held = heldRead ?? [];
    const wanted = new Set(c.badgeIds);
    const heldHere = held.filter((id) => wanted.has(id));
    const claimable = eligible
      .map(Number)
      .filter((id) => wanted.has(id) && !heldHere.includes(id));
    const funds = spender
      ? await orNull(readEntryFunds(c.token as Address, address as Address, spender), "funds")
      : null;
    let previous: Record<string, unknown> | null = null;
    if (prev) {
      const enteredPrev = await hasEntered(db, prev.id, linked);
      const wonPrev = linked.some((w) => prevWinners.includes(w.toLowerCase()));
      previous = {
        entered: enteredPrev,
        won: wonPrev,
        prize: wonPrev ? await prizeState(prev.dropId, linked) : null,
        // False between the close and the draw: there is no result to
        // open yet, and "you did not win" would be a guess.
        drawn: prev.status !== "open",
      };
    }
    // Missions are counted from the runs of the week. Null when the read
    // failed: the card then says nothing, instead of showing zero progress.
    const missions = parseMissions(c.missions) ?? [];
    const missionRuns =
      missions.length > 0
        ? await orNull(missionRunsOf(db, linked, c), "missionRuns")
        : [];
    const [entered, enteredBefore] = await Promise.all([
      hasEntered(db, c.id, linked),
      enteredAnyOther(db, c.id, linked),
    ]);
    // A closed challenge shows its own result. The claim pays the wallet
    // that asks, so only that wallet's own win counts here.
    const wonHere =
      !live &&
      ((c.result as Result)?.winners ?? []).some(
        (w) => w.toLowerCase() === address,
      );
    body.player = {
      entered,
      // Paid into any earlier challenge, from any linked wallet.
      enteredBefore,
      // Can this player still meet every mission before the close? Only
      // asked before entering: the card then tells a player who cannot,
      // instead of letting them pay for nothing. Null when unknown.
      reach:
        !entered && missionRuns
          ? missionsReachable(missions, missionRuns, now, c.closesAt, await playerTimeZone(params.get("tz"), linked))
          : null,
      missions: missionRuns ? missionProgress(missions, missionRuns) : null,
      // How far along each badge of this challenge the player is.
      progress: stats ? badgeProgress(stats, c.badgeIds) : [],
      previous,
      // Where the prize of this challenge stands, so the card can claim it
      // without a trip to the profile. Null: still open, or not a winner.
      prize: wonHere ? await prizeState(c.dropId, [address]) : null,
      // B060 free weekly track, null for a week that does not count for it
      // (before w51, or no missions). weekDone: this week finished so far
      // (null when the runs or, for a week with badges, the chain could not
      // be read). weeksCompleted: reviewed weeks, what badges 95-99 read;
      // awaitingReview: built weeks T&S has not signed off yet.
      free: countsForFreeTrack(c)
        ? {
            weekDone:
              missionRuns && (heldRead !== null || c.badgeIds.length === 0)
                ? completedWeek(missionsDone(missions, missionRuns), c.badgeIds, new Set(held))
                : null,
            weeksCompleted: stats ? stats.freeWeeksCompleted : null,
            awaitingReview: await freeWeeksOf(db, linked, false).catch(() => null),
            next: stats ? nextFreeTier(stats.freeWeeksCompleted) : null,
          }
        : null,
      held: heldHere,
      heldKnown: heldRead !== null,
      claimable,
      allowance: funds ? funds.allowance.toString() : null,
      balance: funds ? funds.balance.toString() : null,
    };
  }
  return body;
}
