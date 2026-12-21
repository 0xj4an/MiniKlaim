import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();
import { lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { flightSnapshots } from "../lib/db/schema";
import { createLogger } from "../lib/logger";
import { ORPHAN_IDLE_HOURS, closeIdleRuns } from "../lib/runs/autoClose";

const log = createLogger("script:finalize-orphans");

/**
 * Auto-finalize orphan runs: any open run with no block (or, without blocks,
 * no start) in the last 6 hours is closed at its last block
 * (lib/runs/autoClose.ts). A run that is still capturing is left alone
 * however long it is. Anything idle that long is a dropped
 * session (app killed, phone died, network lost). Un-closed orphans block
 * the client's "pending claim" prompt and skew the per-user run count.
 *
 * Idempotent. Safe to run every hour.
 *
 * Run:  npm run runs:finalize-orphans
 */

/** Aircraft snapshots of plane runs (lib/runs/flightCheck.ts) older than this prove nothing. */
const FLIGHT_SNAPSHOT_KEEP_HOURS = 48;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    log.error("DATABASE_URL not set");
    process.exit(1);
  }
  const client = postgres(url, { max: 1 });
  const db = drizzle(client);

  const closed = await closeIdleRuns(db, { idleHours: ORPHAN_IDLE_HOURS });

  if (closed.length === 0) {
    log.info("no orphan runs found", { idleHours: ORPHAN_IDLE_HOURS });
  } else {
    log.info("closed orphan runs", { count: closed.length });
    for (const r of closed) {
      const ageHrs = (Date.now() - r.startedAt.getTime()) / 3600000;
      // What the run looked like when it was abandoned, to tell a player
      // who never claimed from a claim that died in the wallet (P208).
      log.info("orphan closed", {
        runId: r.id,
        ageHours: ageHrs.toFixed(1),
        blocks: r.hexesClaimed,
        mintStatus: r.mintStatus ?? "none",
        lastClaimAt: r.lastClaimAt?.toISOString() ?? "never",
      });
    }
  }

  const pruned = await db
    .delete(flightSnapshots)
    .where(lt(flightSnapshots.at, new Date(Date.now() - FLIGHT_SNAPSHOT_KEEP_HOURS * 3600 * 1000)))
    .returning({ id: flightSnapshots.id });
  if (pruned.length > 0) log.info("pruned flight snapshots", { count: pruned.length });

  await client.end();
}

void main();
