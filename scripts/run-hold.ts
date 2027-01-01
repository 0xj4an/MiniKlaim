import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();
import postgres from "postgres";
import { createLogger } from "../lib/logger";

const log = createLogger("script:run-hold");

/**
 * Put a run on a Trust and Safety hold, lift one, or list them (B073). A held
 * run's blocks are not settled by the relayer (backlog pass, retry cron,
 * sponsored claim) until the hold is lifted; the next backlog pass then
 * settles them as usual. Dry run unless --write.
 *
 *   npx tsx scripts/run-hold.ts --list
 *   npx tsx scripts/run-hold.ts --run <uuid> --reason "<case or report path>" --by trust-and-safety [--write]
 *   npx tsx scripts/run-hold.ts --release --run <uuid> [--write]
 *
 * The reason and --by are stored and printed: a case note or report path and
 * a role, never a wallet or a player's name.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    log.error("DATABASE_URL not set");
    process.exit(1);
  }
  const write = process.argv.includes("--write");
  const sql = postgres(url, { max: 1 });
  try {
    if (process.argv.includes("--list")) {
      const rows = await sql<{ run_id: string; reason: string; held_by: string; created_at: Date; unminted: number }[]>`
        SELECT rh.run_id, rh.reason, rh.held_by, rh.created_at,
          (SELECT COUNT(*)::int FROM hexes h WHERE h.run_id = rh.run_id AND h.minted_at IS NULL) AS unminted
        FROM run_holds rh ORDER BY rh.created_at`;
      console.log(JSON.stringify(rows, null, 2));
      return;
    }
    const runId = arg("--run");
    if (!runId || !UUID.test(runId)) {
      log.error("pass --run <uuid> (or --list)");
      process.exit(1);
    }
    const [run] = await sql<{ ended: boolean; unminted: number; held: boolean }[]>`
      SELECT r.ended_at IS NOT NULL AS ended,
        (SELECT COUNT(*)::int FROM hexes h WHERE h.run_id = r.id AND h.minted_at IS NULL) AS unminted,
        EXISTS (SELECT 1 FROM run_holds rh WHERE rh.run_id = r.id) AS held
      FROM runs r WHERE r.id = ${runId}`;
    if (!run) {
      log.error("run not found", { runId });
      process.exit(1);
    }
    if (process.argv.includes("--release")) {
      if (!run.held) {
        console.log(JSON.stringify({ runId, action: "release", note: "not held, nothing to do" }));
        return;
      }
      if (write) await sql`DELETE FROM run_holds WHERE run_id = ${runId}`;
      console.log(JSON.stringify({ runId, action: "release", unminted: run.unminted, written: write }));
      return;
    }
    const reason = arg("--reason")?.trim();
    const by = arg("--by")?.trim();
    if (!reason || !by) {
      log.error("a hold needs --reason and --by");
      process.exit(1);
    }
    if (/0x[0-9a-f]{40}/i.test(reason) || /0x[0-9a-f]{40}/i.test(by)) {
      log.error("the reason and --by must not carry a wallet address");
      process.exit(1);
    }
    if (write) {
      await sql`INSERT INTO run_holds (run_id, reason, held_by) VALUES (${runId}, ${reason}, ${by})
        ON CONFLICT (run_id) DO UPDATE SET reason = EXCLUDED.reason, held_by = EXCLUDED.held_by`;
    }
    console.log(JSON.stringify({ runId, action: run.held ? "update" : "hold", ended: run.ended, unminted: run.unminted, written: write }));
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  log.error("run-hold crashed", { error: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
