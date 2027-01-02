import { cellToParent } from "h3-js";
import { and, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { Address } from "viem";
import { db } from "@/lib/db";
import { hexes, runs, users } from "@/lib/db/schema";
import { addressesForPlayer } from "@/lib/players";
import { bestCheckedRunsOf } from "@/lib/onchain/checkedRuns";
import { companionCaptures, fairConquests } from "@/lib/fairConquests";
import { leaguePodiums } from "@/lib/league/read";
import { freeWeeksOf } from "@/lib/freeTrack/store";
import { crewStatsFor } from "@/lib/onchain/crewBadges";
import { conquestsOf } from "@/lib/playerConquests";
import {
  type BadgeStats,
  bestWeekDays,
  eligibleFromStats,
  REGULAR_RUN_HEXES,
} from "@/lib/onchain/badgeRules";
import { streakDays, streaksFrom } from "@/lib/runs/streak";
import { inBatches, STATS_PARALLEL } from "@/lib/stats/limit";
import { runsSummaryOf } from "@/lib/stats/runsSummary";
import { isValidTimeZone, localDay } from "@/lib/runs/streakMath";

export { badgeProgress, BADGE_RULES, eligibleFromStats } from "@/lib/onchain/badgeRules";
export type { BadgeProgress, BadgeStats } from "@/lib/onchain/badgeRules";

// A "city" is an H3 resolution-5 cluster (~city scale), the same grouping the
// territory map uses. Distinct res-5 parents of a player's owned hexes.
const CITY_RESOLUTION = 5;

/**
 * Compute the full set of badge IDs a player currently qualifies for, derived
 * from their lifetime stats. The contract skips badges already held, so callers
 * can pass this whole list. Shared by the player voucher and the no-balance
 * sponsor mint.
 */
export async function computeEligibleBadgeIds(
  player: Address,
): Promise<bigint[]> {
  return eligibleFromStats(await computeBadgeStats(player));
}

/**
 * Lifetime stats behind the badges, for a player.
 *
 * Every figure spans the player's linked wallets, because a badge is an
 * achievement of the player and not of one address: `/api/users/:a/stats`,
 * the profile and the leaderboard have always counted that way, and
 * `getPlayerStreaks` below already did. The rest of this function did not,
 * and the gap was not theoretical. Measured on 4 Nov 2026 for the only player
 * with two wallets: 7,693 + 6,250 blocks, 76 + 67 runs and 417 + 251
 * conquests, so his profile showed 13,943 blocks and 143 runs while this
 * counted 7,693 and 76. Three badges he had earned were never offered to him:
 * dominion (10,000 blocks), veteran (100 runs) and conqueror (500 conquests).
 *
 * Held badges are already a union across the same wallets, so this makes the
 * two sides of the comparison agree.
 */
/**
 * Regular (66): the most local days in one Mon-Sun week with a run of 10+
 * blocks, across the player's linked wallets. Shared by the claim and by the
 * profile routes (/api/users/<address>/stats, /api/profile/<username>), so a
 * profile never shows locked a badge the claim offers. Runs are bucketed in
 * the zone each was played in, like the streak (lib/runs/streak.ts explains
 * why not in SQL); a run without its own zone falls back to the player's,
 * then to UTC.
 */
export async function bestWeekBigRunDaysOf(linked: string[]): Promise<number> {
  const [bigRunRows, userZones] = await Promise.all([
    db
      .select({ endedAt: runs.endedAt, timeZone: runs.timeZone })
      .from(runs)
      .where(
        and(
          inArray(runs.userAddress, linked),
          isNotNull(runs.endedAt),
          gte(runs.hexesClaimed, REGULAR_RUN_HEXES),
        ),
      ),
    db
      .select({ timeZone: users.timeZone })
      .from(users)
      .where(and(inArray(users.address, linked), isNotNull(users.timeZone))),
  ]);
  const fallbackZone =
    userZones.map((u) => u.timeZone).find(isValidTimeZone) ?? "UTC";
  const days = bigRunRows.flatMap((r) =>
    r.endedAt
      ? [
          localDay(
            r.endedAt.getTime(),
            isValidTimeZone(r.timeZone) ? r.timeZone : fallbackZone,
          ),
        ]
      : [],
  );
  return bestWeekDays(days);
}

/** The badge stats that read the blocks a player holds right now. */
export type OwnedBlockStats = Pick<BadgeStats, "hexesOwned" | "cityCount" | "countryCount">;

/** Every other badge stat: what the player did, not what they hold now. */
export type LifetimeBadgeStats = Omit<BadgeStats, keyof OwnedBlockStats>;

/**
 * The blocks, cities and countries a player holds right now, as one
 * aggregate in Postgres. Another player's capture changes them without this
 * player doing anything, so the display copy (lib/onchain/displayBadgeStats.ts)
 * reads them fresh on every call.
 *
 * It used to read every owned block's id into Node and take cellToParent of
 * each one: 5,163 rows per call on average and 26,626 for two-wallet players
 * (pg_stat_statements, 162k calls since 19 Nov 2026), all on the main thread,
 * on the challenge card and on every claim. Now no row leaves the database.
 *
 * The city is the H3 res-5 parent, taken from the index bits: a cell's
 * resolution sits in bits 52-55 and its digit for resolution r in the three
 * bits at 3 * (15 - r). Clearing the resolution and the digits for 6 to 15
 * (the low 30 bits) leaves the same value for every cell under one res-5
 * parent, and a different one for different parents. That holds for any
 * cell at res 5 or finer. In prod all but 2 of 1,309,105 blocks are res 12
 * (2 Jan 2027; the 2 are res 9, each the only block of its wallet). `offRes`
 * counts the blocks that are not res 12, and any such block sends the whole
 * answer down the old path (exact, and cheap for those 2 one-block wallets)
 * instead of trusting the mask.
 *
 * OWNED_STATS_SQL=off uses the old path always (env change, no deploy).
 */
export const BLOCK_RESOLUTION = 12;

const H3_BITS = sql.raw("('x' || lpad(h3_id, 16, '0'))::bit(64)::bigint");
const CITY_MASK = sql.raw(`(~((15::bigint << 52) | ((1::bigint << ${3 * (15 - CITY_RESOLUTION)}) - 1)))`);

export function ownedStatsSqlOn(): boolean {
  return process.env.OWNED_STATS_SQL?.trim().toLowerCase() !== "off";
}

/** The owned-block stats, one aggregate (see above); the old path when it cannot be trusted. */
export async function ownedStatsOf(wallets: string[]): Promise<OwnedBlockStats> {
  if (!ownedStatsSqlOn()) return ownedStatsInNode(wallets);
  const [row] = (await db.execute(sql`
    select count(*)::int as "hexesOwned",
           count(distinct ${H3_BITS} & ${CITY_MASK})::int as "cityCount",
           count(distinct country)::int as "countryCount",
           count(*) filter (where ((${H3_BITS} >> 52) & 15) <> ${BLOCK_RESOLUTION})::int as "offRes"
    from hexes
    where owner_address = any(${sql.param(wallets)}::text[])`)) as unknown as {
    hexesOwned: number;
    cityCount: number;
    countryCount: number;
    offRes: number;
  }[];
  if (!row || Number(row.offRes) > 0) return ownedStatsInNode(wallets);
  return {
    hexesOwned: Number(row.hexesOwned),
    cityCount: Number(row.cityCount),
    countryCount: Number(row.countryCount),
  };
}

/**
 * The old path: every owned block's id read into Node, parents taken with
 * h3-js. Kept as the fallback and as the reference the DB test compares to.
 */
export async function ownedStatsInNode(wallets: string[]): Promise<OwnedBlockStats> {
  const [ownedHexes, countryRows] = await Promise.all([
    db
      .select({ h3Id: hexes.h3Id })
      .from(hexes)
      .where(inArray(hexes.ownerAddress, wallets)),
    db
      .selectDistinct({ country: hexes.country })
      .from(hexes)
      .where(and(inArray(hexes.ownerAddress, wallets), isNotNull(hexes.country))),
  ]);
  return {
    hexesOwned: ownedHexes.length,
    cityCount: new Set(
      ownedHexes.map((h) => cellToParent(h.h3Id, CITY_RESOLUTION)),
    ).size,
    countryCount: countryRows.length,
  };
}

function lifetimeTasks(lower: string, wallets: string[]) {
  return [
    () => runsSummaryOf(wallets),
    () => conquestsOf(wallets),
    // The wallets are already known: no second addressesForPlayer.
    async () => streaksFrom(await streakDays(wallets)),
    () => bestWeekBigRunDaysOf(wallets),
    () => bestCheckedRunsOf(wallets),
    () => companionCaptures(wallets),
    () => leaguePodiums(lower),
    () => freeWeeksOf(db, wallets, true),
    () => crewStatsFor(lower),
  ] as const;
}

type Settled<T extends readonly (() => Promise<unknown>)[]> = {
  [K in keyof T]: Awaited<ReturnType<T[K]>>;
};
type LifetimeResults = Settled<ReturnType<typeof lifetimeTasks>>;

function lifetimeFrom([
  runTotals,
  conquests,
  streaks,
  bestWeek,
  checked,
  captureLog,
  podiums,
  freeWeeks,
  crew,
]: LifetimeResults): LifetimeBadgeStats {
  return {
    totalRuns: runTotals.totalRuns,
    bestRunHexes: runTotals.bestRunHexes,
    bestRunDistance: runTotals.bestRunDistance,
    lifetimeDistance: runTotals.lifetimeDistance,
    conquests,
    fairConquests: fairConquests(
      conquests,
      captureLog.logged,
      captureLog.companion,
    ),
    // Streaks: consecutive days with at least one captured block. The best
    // streak ever counts, so a player who reached it but did not claim while it
    // was alive still gets the badge on their next claim.
    streak: streaks.best,
    bestWeekBigRunDays: bestWeek,
    bestCheckedRunHexes: checked.hexes,
    bestCheckedRunDistance: checked.distance,
    leaguePodiums: podiums,
    freeWeeksCompleted: freeWeeks,
    ...crew,
  };
}

/**
 * `linked`: the player's wallets when the caller already read them
 * (addressesForPlayer), so they are not looked up a second time.
 */
export async function computeBadgeStats(
  player: Address,
  linked?: string[],
): Promise<BadgeStats> {
  const lower = player.toLowerCase();
  const wallets = linked ?? (await addressesForPlayer(lower));

  // At most STATS_PARALLEL queries in flight for one build (B090c): started
  // all at once they took most of the pool of 10 for one player.
  const [owned, ...rest] = await inBatches(STATS_PARALLEL, [
    () => ownedStatsOf(wallets),
    ...lifetimeTasks(lower, wallets),
  ] as const);
  return { ...owned, ...lifetimeFrom(rest) };
}

/** The owned-block stats alone. */
export function ownedBlockStats(wallets: string[]): Promise<OwnedBlockStats> {
  return ownedStatsOf(wallets);
}

/** Every stat but the owned-block ones, capped like computeBadgeStats. */
export async function lifetimeBadgeStats(
  player: string,
  wallets: string[],
): Promise<LifetimeBadgeStats> {
  return lifetimeFrom(
    await inBatches(STATS_PARALLEL, lifetimeTasks(player.toLowerCase(), wallets)),
  );
}
