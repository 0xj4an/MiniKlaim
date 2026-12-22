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
import { createLogger } from "@/lib/logger";
import {
  badgeProgress,
  computeBadgeStats,
  eligibleFromStats,
} from "@/lib/onchain/badgeEligibility";
import { onchainBadgeIdsHeldOrThrow } from "@/lib/onchain/badges";
import { ownerNameMap } from "@/lib/ownerNames";
import { addressesForPlayer } from "@/lib/players";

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
 * The challenge to show now, and with `?address=` where this player stands:
 * entered or not, which of its badges they hold onchain, and which they have
 * earned but not claimed (they only count once minted).
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const raw = params.get("address")?.toLowerCase() ?? "";
  const address = /^0x[a-f0-9]{40}$/.test(raw) ? raw : null;
  try {
    const now = new Date();
    const c = await currentChallenge(db, now);
    if (!c) return NextResponse.json({ challenge: null });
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
        Promise.all(
          linked.map((w) => onchainBadgeIdsHeldOrThrow(w as Address)),
        ).then(
          (lists) => Array.from(new Set(lists.flat())),
          () => null,
        ),
        computeBadgeStats(address as Address).catch(() => null),
      ]);
      const eligible = stats ? eligibleFromStats(stats) : [];
      const held = heldRead ?? [];
      const wanted = new Set(c.badgeIds);
      const heldHere = held.filter((id) => wanted.has(id));
      const claimable = eligible
        .map(Number)
        .filter((id) => wanted.has(id) && !heldHere.includes(id));
      const funds = spender
        ? await readEntryFunds(
            c.token as Address,
            address as Address,
            spender,
          ).catch(() => null)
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
          ? await missionRunsOf(db, linked, c).catch(() => null)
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
        // (before w54, or no missions). weekDone: this week finished so far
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
    return NextResponse.json(body, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    log.error("current challenge failed", {
      error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
    });
    return NextResponse.json({ challenge: null }, { status: 500 });
  }
}
