import { cellToParent } from "h3-js";
import { and, count, desc, gte, inArray, isNotNull, sql } from "drizzle-orm";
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
import { getPlayerStreaks } from "@/lib/runs/streak";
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

/**
 * `linked`: the player's wallets when the caller already read them
 * (addressesForPlayer), so they are not looked up a second time.
 */
export async function computeBadgeStats(
  player: Address,
  linked?: string[],
): Promise<BadgeStats> {
  const lower = player.toLowerCase();

  linked ??= await addressesForPlayer(lower);

  const [
    ownedHexes,
    runCountRow,
    bestRunRow,
    bestDistRow,
    lifetimeRow,
    conquests,
    countryRows,
    streaks,
    bestWeek,
    checked,
    captureLog,
    podiums,
    freeWeeks,
    crew,
  ] = await Promise.all([
    db
      .select({ h3Id: hexes.h3Id })
      .from(hexes)
      .where(inArray(hexes.ownerAddress, linked)),
    db
      .select({ c: count() })
      .from(runs)
      .where(inArray(runs.userAddress, linked)),
    db
      .select({ hexesClaimed: runs.hexesClaimed })
      .from(runs)
      .where(inArray(runs.userAddress, linked))
      .orderBy(desc(runs.hexesClaimed))
      .limit(1),
    db
      .select({ distanceMeters: runs.distanceMeters })
      .from(runs)
      .where(inArray(runs.userAddress, linked))
      .orderBy(desc(runs.distanceMeters))
      .limit(1),
    db
      .select({ total: sql<number>`coalesce(sum(${runs.distanceMeters}), 0)` })
      .from(runs)
      .where(inArray(runs.userAddress, linked)),
    conquestsOf(linked),
    db
      .selectDistinct({ country: hexes.country })
      .from(hexes)
      .where(
        and(inArray(hexes.ownerAddress, linked), isNotNull(hexes.country)),
      ),
    getPlayerStreaks(lower),
    bestWeekBigRunDaysOf(linked),
    bestCheckedRunsOf(linked),
    companionCaptures(linked),
    leaguePodiums(lower),
    freeWeeksOf(db, linked, true),
    crewStatsFor(lower),
  ]);

  const stats: BadgeStats = {
    totalRuns: runCountRow[0]?.c ?? 0,
    hexesOwned: ownedHexes.length,
    bestRunHexes: bestRunRow[0]?.hexesClaimed ?? 0,
    bestRunDistance: bestDistRow[0]?.distanceMeters ?? 0,
    lifetimeDistance: Number(lifetimeRow[0]?.total ?? 0),
    cityCount: new Set(
      ownedHexes.map((h) => cellToParent(h.h3Id, CITY_RESOLUTION)),
    ).size,
    conquests,
    fairConquests: fairConquests(
      conquests,
      captureLog.logged,
      captureLog.companion,
    ),
    countryCount: countryRows.length,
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
  return stats;
}
