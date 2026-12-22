import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

/**
 * Freeze a closed week's crew scores (B016). Without --write it lists them;
 * with --write it stores the week once (crew_weeks + crew_weekly). Since B080
 * the first crew read after Monday 00:15Z stores last week on its own
 * (lib/crew/autoWeek.ts); this is for a week before that or a store that
 * keeps failing. The board shows a week only after `crew:review --write`.
 *
 * Run:  npm run crew:week -- --week YYYY-MM-DD [--write]
 * Env:  DATABASE_URL
 */
async function main() {
  const { createLogger } = await import("../lib/logger");
  const { crewWeekRows, writeCrewWeek } = await import("../lib/crew/snapshot");
  const { crewWeekOf } = await import("../lib/crew/rules");
  const log = createLogger("script:crew-week");

  const i = process.argv.indexOf("--week");
  const week = i > 0 ? process.argv[i + 1] : undefined;
  if (!week || crewWeekOf(new Date(`${week}T00:00:00Z`)) !== week) {
    log.error("--week must be a Monday, YYYY-MM-DD", { week });
    process.exit(1);
  }
  if (!process.argv.includes("--write")) {
    console.log(JSON.stringify(await crewWeekRows(week), null, 2));
    log.info("crews listed (pass --write to store the week)", { week });
    process.exit(0);
  }
  const res = await writeCrewWeek(week);
  if ("reason" in res) {
    log.error("not written", res);
    process.exit(1);
  }
  log.info("week stored", { week, ...res });
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
