import { and, eq, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { runs } from "@/lib/db/schema";
import { BLOCK_STEP_M, LATE_MAX_BLOCKS, idleCeilingKmh } from "@/lib/runs/lateClaims";
import { labelEndedRun } from "@/lib/runs/labelRun";
import { MOVE_MODES } from "@/lib/runs/moveMode";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

/** Opening the app closes the player's runs with no block for this long. */
export const ACTIVE_IDLE_HOURS = 2;
/** The hourly orphan job closes anyone's runs with no block for this long. */
export const ORPHAN_IDLE_HOURS = 6;

export type ClosedRun = {
  id: string;
  startedAt: Date;
  endedAt: Date | null;
  hexesClaimed: number;
  mintStatus: string | null;
  lastClaimAt: Date | null;
  lateAllowance: number | null;
  userAddress: string;
  distanceMeters: number;
  serverDistanceMeters: number;
  declaredMode: string | null;
  maxSustainedKmh: number | null;
};

/**
 * Close open runs with no activity (last block, or the start when there is
 * none) for `idleHours`. The run ends at its last block, or `idleHours` after
 * the start when it has none, so the duration in history stays honest, and
 * it is marked auto_closed_at. A long run that keeps capturing stays open.
 * Each closed run then gets its move mode and the fast-travel watch, like a
 * run the phone finished (B085: these used to keep move_mode null).
 */
export async function closeIdleRuns(
  database: Db,
  opts: { idleHours: number; userAddress?: string; now?: Date },
): Promise<ClosedRun[]> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - opts.idleHours * 3_600_000);
  const hours = sql.raw(String(Math.trunc(opts.idleHours)));
  // The idle-gap cap for late blocks (lib/runs/lateClaims.ts idleGapCap),
  // frozen now: the gap from the last block (or the start) to this close at
  // the declared mode's ceiling. Mode names and ceilings are constants.
  const ceilingKmh = sql.raw(
    `case ${MOVE_MODES.map((m) => `when declared_mode = '${m}' then ${idleCeilingKmh(m)}`).join(" ")} else ${idleCeilingKmh(null)} end`,
  );
  const gapHours = sql`greatest(0, extract(epoch from (${now.toISOString()}::timestamptz - coalesce(${runs.lastClaimAt}, ${runs.startedAt})))) / 3600.0`;
  const closed = await database
    .update(runs)
    .set({
      endedAt: sql`coalesce(${runs.lastClaimAt}, ${runs.startedAt} + interval '${hours} hours')`,
      autoClosedAt: now,
      lateAllowance: sql`least(${LATE_MAX_BLOCKS}, ceil(${gapHours} * ${ceilingKmh} * 1000 / ${BLOCK_STEP_M}))::int`,
    })
    .where(
      and(
        isNull(runs.endedAt),
        sql`coalesce(${runs.lastClaimAt}, ${runs.startedAt}) < ${cutoff.toISOString()}::timestamptz`,
        opts.userAddress ? eq(runs.userAddress, opts.userAddress.toLowerCase()) : undefined,
      ),
    )
    .returning({
      id: runs.id,
      startedAt: runs.startedAt,
      endedAt: runs.endedAt,
      hexesClaimed: runs.hexesClaimed,
      mintStatus: runs.mintStatus,
      lastClaimAt: runs.lastClaimAt,
      lateAllowance: runs.lateAllowance,
      userAddress: runs.userAddress,
      distanceMeters: runs.distanceMeters,
      serverDistanceMeters: runs.serverDistanceMeters,
      declaredMode: runs.declaredMode,
      maxSustainedKmh: runs.maxSustainedKmh,
    });
  for (const run of closed) await labelEndedRun(database, run, "auto-close");
  return closed;
}
