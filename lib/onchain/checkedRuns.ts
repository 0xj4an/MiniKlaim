import { and, gte, inArray, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { runs } from "@/lib/db/schema";
import { isCheckedRun } from "@/lib/onchain/checkedRunRule";

export { B024_LIVE_AT, isCheckedRun } from "@/lib/onchain/checkedRunRule";
export type { RunForCheck } from "@/lib/onchain/checkedRunRule";

/** Floors of the ladders that read checked runs; smaller runs never matter. */
const MIN_HEXES = 1_000;
const MIN_METERS = 100_000;

/**
 * Best checked run of a player across linked wallets: blocks (Storm to
 * Cataclysm, 89/90/92/93) and distance (Road trip to Crossing, 74-77). Only
 * runs that could reach the first step of either ladder are read.
 */
export async function bestCheckedRunsOf(
  linked: string[],
): Promise<{ hexes: number; distance: number }> {
  const rows = await db
    .select({
      startedAt: runs.startedAt,
      declaredMode: runs.declaredMode,
      maxSustainedKmh: runs.maxSustainedKmh,
      airborne: runs.airborne,
      flightProof: runs.flightProof,
      hexesClaimed: runs.hexesClaimed,
      distanceMeters: runs.distanceMeters,
    })
    .from(runs)
    .where(
      and(
        inArray(runs.userAddress, linked),
        or(gte(runs.hexesClaimed, MIN_HEXES), gte(runs.distanceMeters, MIN_METERS)),
      ),
    );
  let hexes = 0;
  let distance = 0;
  for (const r of rows) {
    if (!isCheckedRun(r)) continue;
    hexes = Math.max(hexes, r.hexesClaimed);
    distance = Math.max(distance, r.distanceMeters);
  }
  return { hexes, distance };
}
