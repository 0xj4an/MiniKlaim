import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

/**
 * Trust and Safety's weekly crew review (B016). Lists a stored week's crews
 * with their hold reasons; with --write, marks the week reviewed so "Top
 * crews" shows it. Trust and Safety (read-only DB) runs it without --write
 * and posts a sign-off with the hold list; Release then runs --write with
 * that --hold list, never before the sign-off.
 *
 * Run:  npm run crew:review -- --week YYYY-MM-DD [--hold id1,id2] [--write]
 * Ids are recruiter player ids as listed.
 * Env:  DATABASE_URL
 */
async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../lib/db");
  const { createLogger } = await import("../lib/logger");
  const { markCrewWeekReviewed } = await import("../lib/crew/snapshot");
  const { crewWeekOf } = await import("../lib/crew/rules");
  const log = createLogger("script:crew-review");

  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const week = arg("--week");
  if (!week || crewWeekOf(new Date(`${week}T00:00:00Z`)) !== week) {
    log.error("--week must be a Monday, YYYY-MM-DD", { week });
    process.exit(1);
  }
  const hold = (arg("--hold") ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
  const rows = await db.execute(sql`
    SELECT recruiter_player AS recruiter, score, size, counted, held, hold_reasons AS "holdReasons"
    FROM crew_weekly WHERE week_start = ${week}::date ORDER BY score DESC`);
  console.log(JSON.stringify(rows, null, 2));
  if (!process.argv.includes("--write")) {
    log.info("crews listed (pass --write to mark the week reviewed)", { week });
    process.exit(0);
  }
  const res = await markCrewWeekReviewed(week, hold);
  if ("reason" in res) {
    log.error("not marked", res);
    process.exit(1);
  }
  log.info("week marked reviewed", { week, ...res });
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
