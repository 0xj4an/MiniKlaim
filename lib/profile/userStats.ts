import { cellToParent } from "h3-js";
import { and, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { hexes } from "@/lib/db/schema";
import { companionCaptures, fairConquestsFrom } from "@/lib/fairConquests";
import { freeWeeksOf } from "@/lib/freeTrack/store";
import { leaguePodiums } from "@/lib/league/read";
import { getRanking, rankForCount } from "@/lib/leaderboardRanking";
import { rankFromSnapshot } from "@/lib/rankSnapshot";
import { territoryMini } from "@/lib/map/territoryMini";
import { bestWeekBigRunDaysOf } from "@/lib/onchain/badgeEligibility";
import { bestCheckedRunsOf } from "@/lib/onchain/checkedRuns";
import { NO_CREW } from "@/lib/onchain/crewBadgeGate";
import { crewStatsFor } from "@/lib/onchain/crewBadges";
import { conquestsOf } from "@/lib/playerConquests";
import { addressesForPlayer } from "@/lib/players";
import { streakDays, streaksFrom } from "@/lib/runs/streak";
import { msFromEnv } from "@/lib/deadline";
import { createLogger } from "@/lib/logger";
import { processShared } from "@/lib/processShared";
import { createSharedCache } from "@/lib/sharedCache";
import { inBatches, STATS_PARALLEL } from "@/lib/stats/limit";
import { runsSummaryOf } from "@/lib/stats/runsSummary";

const log = createLogger("stats:user");

/** A build slower than this logs which parts took the time (never the wallet). */
const SLOW_BUILD_MS = msFromEnv("USER_STATS_SLOW_MS", 3_000);

const PARTS = [
  "owned",
  "runTotals",
  "runDays",
  "conquests",
  "countries",
  "bestWeek",
  "checked",
  "podiums",
  "freeWeeks",
  "crew",
  "captureLog",
] as const;

// H3 resolution-5 cluster = one "city" (matches the territory map grouping).
const CITY_RESOLUTION = 5;

export type UserStats = Awaited<ReturnType<typeof buildUserStats>>;

/** The same tasks, each writing how long it took into `ms` at its index. */
function timedParts<T extends readonly (() => Promise<unknown>)[]>(ms: number[], tasks: T): T {
  return tasks.map((task, i) => async () => {
    const t0 = Date.now();
    try {
      return await task();
    } finally {
      ms[i] = Date.now() - t0;
    }
  }) as unknown as T;
}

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
  const startedAt = Date.now();
  const linked = await addressesForPlayer(lower);
  const linkedMs = Date.now() - startedAt;
  const partMs: number[] = [];
  const [
    owned,
    runTotals,
    runDays,
    conquests,
    countryRows,
    bestWeek,
    checked,
    podiums,
    freeWeeks,
    crew,
    captureLog,
  ] = await inBatches(STATS_PARALLEL, timedParts(partMs, [
    () =>
      db
        .select({ h3Id: hexes.h3Id, minted: isNotNull(hexes.mintedAt) })
        .from(hexes)
        .where(inArray(hexes.ownerAddress, linked)),
    () => runsSummaryOf(linked),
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
  ] as const));

  // Live own count against the snapshot the settle loop builds
  // (lib/rankSnapshot): one small query. Only when it is missing or too old,
  // the leaderboard ranking, which aggregates every block (3 s of a 3.2 s
  // build under load on 12-24).
  const rankStarted = Date.now();
  const snapshotRank = await rankFromSnapshot(db, lower, owned.length).catch(() => null);
  const fromSnapshot = snapshotRank !== null;
  const rank =
    snapshotRank ??
    (await getRanking().then((ranking) => rankForCount(ranking, ranking.groupOf.get(lower), owned.length)));
  const rankMs = Date.now() - rankStarted;

  const totalMs = Date.now() - startedAt;
  if (totalMs >= SLOW_BUILD_MS) {
    // Which part to fix next (B090 follow-up): per-part time, no wallet.
    log.warn("slow stats build", {
      totalMs,
      linkedMs,
      wallets: linked.length,
      rankMs,
      rankFromSnapshot: fromSnapshot,
      ...Object.fromEntries(PARTS.map((name, i) => [`${name}Ms`, partMs[i] ?? -1])),
    });
  }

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
/**
 * After the minute, a copy up to this old is answered at once while a new one
 * builds behind it (users/stats, 2026-12-24). In Caddy's log
 * of 12-23/24, 190 of 454 builds took 2 s or more; 90 of those came within
 * 30 min of the same wallet's previous build, so they now answer from it. A
 * finished run still clears the copy (forgetPlayerStats), so a player's own
 * run shows at once; what lags is land taken by others, by at most this long.
 */
const USER_STATS_STALE_MS = msFromEnv("USER_STATS_STALE_MS", 30 * 60_000);
// On globalThis: the finish route clears it and the stats route reads it, and
// a production build gives each route its own copy of this module.
const cache = processShared("userStats", () =>
  createSharedCache<UserStats>(USER_STATS_TTL_MS, {
    serveStaleWhileRevalidating: true,
    canServeStale: (_value, ageMs) => ageMs < USER_STATS_STALE_MS,
    keepStaleMs: USER_STATS_STALE_MS,
  }),
);

export function userStats(address: string): Promise<UserStats> {
  const lower = address.toLowerCase();
  return cache.get(lower, () => buildUserStats(lower));
}

/**
 * Drop a wallet's kept copy, so the player sees a run they just finished
 * instead of older figures (QA on 681). Per process: the other container
 * keeps its copy, and may answer it for up to USER_STATS_STALE_MS while it
 * rebuilds.
 */
export function forgetUserStats(address: string): void {
  cache.clear(address.toLowerCase());
}

/** Tests only. */
export function clearUserStats(): void {
  cache.clear();
}
