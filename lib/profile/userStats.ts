import { cellToParent } from "h3-js";
import { and, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { hexes } from "@/lib/db/schema";
import { companionCaptures, fairConquestsFrom } from "@/lib/fairConquests";
import { freeWeeksOf } from "@/lib/freeTrack/store";
import { leaguePodiums } from "@/lib/league/read";
import { getRanking, rankForCount } from "@/lib/leaderboardRanking";
import { territoryMini } from "@/lib/map/territoryMini";
import { bestWeekBigRunDaysOf } from "@/lib/onchain/badgeEligibility";
import { bestCheckedRunsOf } from "@/lib/onchain/checkedRuns";
import { NO_CREW } from "@/lib/onchain/crewBadgeGate";
import { crewStatsFor } from "@/lib/onchain/crewBadges";
import { seasonStatsFor } from "@/lib/onchain/seasonBadges";
import { NO_SEASON } from "@/lib/season/badgeResult";
import { conquestsOf } from "@/lib/playerConquests";
import { addressesForPlayer } from "@/lib/players";
import { streakDays, streaksFrom } from "@/lib/runs/streak";
import { createSharedCache } from "@/lib/sharedCache";
import { inBatches, STATS_PARALLEL } from "@/lib/stats/limit";
import { runsSummaryOf } from "@/lib/stats/runsSummary";

// H3 resolution-5 cluster = one "city" (matches the territory map grouping).
const CITY_RESOLUTION = 5;

export type UserStats = Awaited<ReturnType<typeof buildUserStats>>;

/**
 * Everything /api/users/[address]/stats answers, across the player's linked
 * wallets (a wallet with no player counts alone).
 *
 * B090c: one query for the run totals (was four), one for the blocks with
 * their minted flag (was three: count, minted count, list), and at most
 * STATS_PARALLEL queries in flight, where the route used to start about 15
 * at once against a pool of 10. The optional parts fall back to zero on
 * failure, as before.
 */
async function buildUserStats(lower: string) {
  const linked = await addressesForPlayer(lower);
  const [
    owned,
    runTotals,
    ranking,
    runDays,
    conquests,
    countryRows,
    bestWeek,
    checked,
    podiums,
    freeWeeks,
    crew,
    captureLog,
  ] = await inBatches(STATS_PARALLEL, [
    () =>
      db
        .select({ h3Id: hexes.h3Id, minted: isNotNull(hexes.mintedAt) })
        .from(hexes)
        .where(inArray(hexes.ownerAddress, linked)),
    () => runsSummaryOf(linked),
    () => getRanking(),
    () => streakDays(linked),
    () => conquestsOf(linked),
    () =>
      db
        .selectDistinct({ country: hexes.country })
        .from(hexes)
        .where(and(inArray(hexes.ownerAddress, linked), isNotNull(hexes.country))),
    // Regular (66) needs it, or the profile shows locked what the claim offers.
    () => bestWeekBigRunDaysOf(linked).catch(() => 0),
    // Vehicle-range badges (74-77, 89, 90, 92, 93) read checked runs only.
    () => bestCheckedRunsOf(linked).catch(() => ({ hexes: 0, distance: 0 })),
    // League podium badges (100-102).
    () => leaguePodiums(lower).catch(() => 0),
    // Free weekly track badges (95-99): reviewed weeks only.
    () => freeWeeksOf(db, linked, true).catch(() => 0),
    // Crew badges (56-63): zero while they are closed (crewBadgeGate.ts).
    () => crewStatsFor(lower).catch(() => NO_CREW),
    // The gated conquest badges (B055) read it, for the same reason.
    () => companionCaptures(linked).catch(() => null),
  ] as const);

  // Season 1 badges (103-104): no query before the season closes.
  const season = await seasonStatsFor(linked).catch(() => NO_SEASON);

  // Live own count against the shared leaderboard snapshot (rankForCount).
  const rank = rankForCount(ranking, ranking.groupOf.get(lower), owned.length);
  const { current: streak, best: bestStreak, restDays, restDaysCovering } = streaksFrom(runDays);
  const ids = owned.map((h) => h.h3Id);

  return {
    hexesOwned: owned.length,
    hexesMinted: owned.filter((h) => h.minted).length,
    totalRuns: runTotals.totalRuns,
    bestRunHexes: runTotals.bestRunHexes,
    bestRunDistanceMeters: runTotals.bestRunDistance,
    rank,
    streak,
    bestStreak,
    // Rest days held, and missed days one is covering right now (streakMath).
    restDays,
    restDaysCovering,
    lifetimeDistanceMeters: runTotals.lifetimeDistance,
    cityCount: new Set(ids.map((h) => cellToParent(h, CITY_RESOLUTION))).size,
    conquests,
    fairConquests: fairConquestsFrom(conquests, captureLog),
    countryCount: countryRows.length,
    bestWeekBigRunDays: bestWeek,
    bestCheckedRunHexes: checked.hexes,
    bestCheckedRunDistanceMeters: checked.distance,
    leaguePodiums: podiums,
    freeWeeksCompleted: freeWeeks,
    ...crew,
    ...season,
    // The home screen's thumbnail of the player's land (lib/map/territoryMini).
    // Built from the block list this read already has, so it adds no query.
    mini: territoryMini(ids),
  };
}

/**
 * Kept a minute per wallet, with one build per wallet in flight (B090b), the
 * same as the challenge card's badge stats (B090, lib/onchain/
 * displayBadgeStats.ts). This route led ui_api_slow (250 of 822 slow calls in
 * 24 h on 2026-12-23): the home screen, the profile and every retry each ran
 * the whole build. A second call within the minute, or while a build runs,
 * gets that build. Display only: claims read fresh (computeBadgeStats).
 */
const USER_STATS_TTL_MS = 60_000;
const cache = createSharedCache<UserStats>(USER_STATS_TTL_MS);

export function userStats(address: string): Promise<UserStats> {
  const lower = address.toLowerCase();
  return cache.get(lower, () => buildUserStats(lower));
}

/**
 * Drop a wallet's kept copy, so the player sees a run they just finished
 * instead of figures up to a minute old (QA on 681). Per process: the other
 * container keeps its copy until the minute is up.
 */
export function forgetUserStats(address: string): void {
  cache.clear(address.toLowerCase());
}

/** Tests only. */
export function clearUserStats(): void {
  cache.clear();
}
