import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

/**
 * One-off repair for league rows left under a player key that changed before
 * re-keying shipped (a wallet's first player row, or a wallet link that
 * merged its player away). Lists every stale key in the open week and the 4
 * before it, where it would go and which rows a week would keep; with
 * --write, moves them. A key with no single successor is listed, never moved.
 *
 * Run:  npx tsx scripts/league-rekey.ts           (dry run, read only)
 *       npx tsx scripts/league-rekey.ts --write   (only with the owner's OK)
 * Env:  DATABASE_URL
 */
async function main() {
  const { createLogger } = await import("../lib/logger");
  const { findStaleKeys, rekeyLeague } = await import("../lib/league/rekey");
  const log = createLogger("script:league-rekey");
  const write = process.argv.includes("--write");

  const stale = await findStaleKeys();
  const report = [];
  for (const s of stale) {
    if (!s.to) {
      report.push({ ...s, actions: [] });
      continue;
    }
    const result = await rekeyLeague([s.from], s.to, { dryRun: !write });
    report.push({ ...s, actions: result.actions });
  }
  console.log(JSON.stringify(report, null, 2));
  log.info(
    write
      ? "league keys moved"
      : "league keys listed (pass --write to move them)",
    {
      stale: stale.length,
      movable: stale.filter((s) => s.to).length,
      unmatched: stale.filter((s) => !s.to).length,
    },
  );
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
