import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { runs } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { finalMoveMode, type MoveMode } from "@/lib/runs/moveMode";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

const log = createLogger("runs:label");

/** What labelling a just-ended run needs from its row. */
export type EndedRun = {
  id: string;
  userAddress: string;
  startedAt: Date;
  endedAt: Date | null;
  hexesClaimed: number;
  distanceMeters: number;
  serverDistanceMeters: number;
  declaredMode: string | null;
  maxSustainedKmh: number | null;
};

/**
 * Labels a run that has just ended with its move mode, logs a declared mode
 * that does not fit the speed, and watches fast travel. The finish route and
 * the server's own close (lib/runs/autoClose.ts) both call it, so a run the
 * phone never finished gets the same label and checks (B085). Never throws:
 * a failed label must not undo the close.
 */
export async function labelEndedRun(
  database: Db,
  run: EndedRun,
  source: "finish" | "auto-close",
): Promise<MoveMode | null> {
  if (!run.endedAt) return null;
  try {
    const durationSec = (run.endedAt.getTime() - run.startedAt.getTime()) / 1000;
    // The server's hex path is the better distance when the client dropped
    // part of its GPS track; take whichever is longer.
    const { mode, mismatch } = finalMoveMode({
      declared: run.declaredMode,
      distanceMeters: Math.max(run.distanceMeters, run.serverDistanceMeters),
      durationSec,
      maxSustainedKmh: run.maxSustainedKmh,
    });
    if (mismatch) {
      log.warn("declared move mode does not fit the speed", {
        runId: run.id,
        source,
        declared: run.declaredMode,
        labelled: mode,
        maxSustainedKmh: run.maxSustainedKmh,
        avgKmh: durationSec > 0 ? Math.round((run.serverDistanceMeters / durationSec) * 3.6) : 0,
      });
    }
    if (mode) {
      await database
        .update(runs)
        .set({ moveMode: mode })
        .where(and(eq(runs.id, run.id), isNull(runs.moveMode)));
    }
    if ((mode === "train" || mode === "plane") && run.hexesClaimed > 0) {
      await watchFastTravel(database, run.userAddress, run.id, mode, run.hexesClaimed);
    }
    return mode;
  } catch (err) {
    log.error("labelling an ended run failed", { runId: run.id, source, err: String(err) });
    return null;
  }
}

/**
 * Trains and planes are allowed, but nobody lives on one. Every fast run is
 * logged, and a player who keeps doing them is flagged for review:
 * FAST_DAYS_FLAG distinct days or FAST_RUNS_FLAG runs in the last 7 days.
 */
const FAST_DAYS_FLAG = 3;
const FAST_RUNS_FLAG = 6;

async function watchFastTravel(
  database: Db,
  player: string,
  runId: string,
  mode: "train" | "plane",
  hexes: number,
) {
  try {
    const [week] = await database
      .select({
        runs: sql<number>`count(*)::int`,
        days: sql<number>`count(distinct date_trunc('day', ${runs.startedAt}))::int`,
        blocks: sql<number>`coalesce(sum(${runs.hexesClaimed}), 0)::int`,
      })
      .from(runs)
      .where(
        and(
          eq(runs.userAddress, player),
          inArray(runs.moveMode, ["train", "plane"]),
          gt(runs.startedAt, sql`now() - interval '7 days'`),
        ),
      );
    const flagged = week.days >= FAST_DAYS_FLAG || week.runs >= FAST_RUNS_FLAG;
    // runId only: the wallet is one join away (runs.user_address), and wallets
    // stay out of logs (B109).
    log.warn(flagged ? "fast travel: frequent, review player" : "fast travel run", {
      runId,
      mode,
      hexes,
      runs7d: week.runs,
      days7d: week.days,
      blocks7d: week.blocks,
    });
  } catch (err) {
    log.error("fast travel watch failed", { runId, err: String(err) });
  }
}
