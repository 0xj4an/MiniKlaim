import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

/**
 * Rank a closed league week again before its review (lib/league/buildWeek.ts
 * rescoreClosedWeek), after scripts/league-rekey.ts fixed its keys. Seats and
 * the next week are left alone; only ranks and scores change.
 *
 * Run:  npx tsx scripts/league-rescore.ts --week YYYY-MM-DD           (dry run)
 *       npx tsx scripts/league-rescore.ts --week YYYY-MM-DD --write   (only with the owner's OK)
 * Prints the changed rows as JSON (member keys, ranks, scores).
 * Env:  DATABASE_URL
 */
async function main() {
  const { createLogger } = await import("../lib/logger");
  const { rescoreClosedWeek } = await import("../lib/league/buildWeek");
  const { weekStartOf } = await import("../lib/league/rules");
  const log = createLogger("script:league-rescore");

  const i = process.argv.indexOf("--week");
  const week = i > 0 ? process.argv[i + 1] : undefined;
  if (!week || weekStartOf(new Date(`${week}T00:00:00Z`)) !== week) {
    log.error("--week must be a Monday, YYYY-MM-DD", { week });
    process.exit(1);
  }
  const write = process.argv.includes("--write");
  const res = await rescoreClosedWeek(week, { dryRun: !write });
  if ("reason" in res) {
    log.error("not ranked again", { week, reason: res.reason });
    process.exit(1);
  }
  console.log(JSON.stringify(res, null, 2));
  log.info(write ? "week ranked again" : "dry run (pass --write to store the ranks)", {
    week,
    changed: res.changes.length,
    podiumsBefore: res.podiumsBefore,
    podiumsAfter: res.podiumsAfter,
  });
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
