import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

/**
 * Build a weekly league by hand (lib/league/buildWeek.ts). The app builds
 * the current week on its own at the first league read after Monday 00:00Z,
 * so this is for a check before that, or a backfill.
 *
 * Run:  npm run league:build -- [--week YYYY-MM-DD] [--write]
 * Without --write it prints the plan (group sizes per level) and writes
 * nothing. --week defaults to the current week (Monday, UTC).
 * Env:  DATABASE_URL
 */
async function main() {
  const { createLogger } = await import("../lib/logger");
  const { ensureWeek, planWeek } = await import("../lib/league/buildWeek");
  const { weekStartOf } = await import("../lib/league/rules");
  const log = createLogger("script:league-build");

  const i = process.argv.indexOf("--week");
  const week = i > 0 ? process.argv[i + 1] : weekStartOf(new Date());
  if (!week || weekStartOf(new Date(`${week}T00:00:00Z`)) !== week) {
    log.error("--week must be a Monday, YYYY-MM-DD", { week });
    process.exit(1);
  }
  if (process.argv.includes("--write")) {
    const built = await ensureWeek(week);
    log.info(built ? "week built" : "week already built (or before the first league week)", {
      week,
    });
  } else {
    const plan = await planWeek(week);
    const members = plan.reduce((a, g) => a + g.members.length, 0);
    log.info("plan (pass --write to build)", {
      week,
      members,
      groups: plan.map((g) => `${g.level}${g.idx > 1 || plan.filter((o) => o.level === g.level).length > 1 ? ` ${g.idx}` : ""}: ${g.members.length}`),
    });
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
