import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { runHolds } from "@/lib/db/schema";

/**
 * Trust and Safety holds (B073): the relayer does not pay to settle a held
 * run's blocks until the hold is lifted. See runHolds in lib/db/schema.ts.
 * Raw queries that pick runs to settle add
 * `NOT EXISTS (SELECT 1 FROM run_holds rh WHERE rh.run_id = r.id)`.
 */

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

export async function isRunHeld(db: Db, runId: string): Promise<boolean> {
  const rows = await db
    .select({ runId: runHolds.runId })
    .from(runHolds)
    .where(eq(runHolds.runId, runId))
    .limit(1);
  return rows.length > 0;
}
