import { inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { runs } from "@/lib/db/schema";

export type RunsSummary = {
  totalRuns: number;
  bestRunHexes: number;
  bestRunDistance: number;
  lifetimeDistance: number;
};

/**
 * A player's run totals in one query: count, best blocks in a run, best
 * distance in a run and lifetime distance. It was four queries over the same
 * rows in both the badge stats and /api/users/[address]/stats (B090c).
 * hexes_claimed and distance_meters are NOT NULL, so max() equals the old
 * "order by desc limit 1".
 */
export async function runsSummaryOf(linked: string[]): Promise<RunsSummary> {
  const [row] = await db
    .select({
      totalRuns: sql<number>`count(*)::int`,
      bestRunHexes: sql<number>`coalesce(max(${runs.hexesClaimed}), 0)::int`,
      bestRunDistance: sql<number>`coalesce(max(${runs.distanceMeters}), 0)::int`,
      lifetimeDistance: sql<string>`coalesce(sum(${runs.distanceMeters}), 0)`,
    })
    .from(runs)
    .where(inArray(runs.userAddress, linked));
  return {
    totalRuns: Number(row?.totalRuns ?? 0),
    bestRunHexes: Number(row?.bestRunHexes ?? 0),
    bestRunDistance: Number(row?.bestRunDistance ?? 0),
    lifetimeDistance: Number(row?.lifetimeDistance ?? 0),
  };
}
