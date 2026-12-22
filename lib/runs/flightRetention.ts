import { and, lt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { flightSnapshots, runs } from "@/lib/db/schema";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

/**
 * Privacy text (lib/i18nDict.ts, "For plane runs only"): the aircraft near
 * the player and their position at that moment are kept 48 hours to check
 * the flight. That covers both the ground snapshots and the proof stored on
 * the run (aircraft hex, callsign, the player's origin and destination
 * points, and since B025 the aircraft's altitude, speed and distance).
 * Nothing needs them longer: a run is force-closed within hours, and the
 * one-aircraft-per-trip rule looks back 3 hours.
 */
export const FLIGHT_DATA_KEEP_HOURS = 48;

export async function trimFlightData(
  database: Db,
  now: Date = new Date(),
): Promise<{ snapshots: number; proofs: number }> {
  const cutoff = new Date(now.getTime() - FLIGHT_DATA_KEEP_HOURS * 3_600_000);
  const snapshots = await database
    .delete(flightSnapshots)
    .where(lt(flightSnapshots.at, cutoff))
    .returning({ id: flightSnapshots.id });
  // Keep only that the run was proved, and how: no aircraft, no position.
  const proofs = await database
    .update(runs)
    .set({ flightProof: sql`jsonb_build_object('by', ${runs.flightProof}->'by', 'trimmed', true)` })
    .where(
      and(
        sql`${runs.flightProof} is not null`,
        sql`(${runs.flightProof}->>'trimmed') is null`,
        sql`coalesce(${runs.lastClaimAt}, ${runs.endedAt}, ${runs.startedAt}) < ${cutoff.toISOString()}::timestamptz`,
      ),
    )
    .returning({ id: runs.id });
  return { snapshots: snapshots.length, proofs: proofs.length };
}
