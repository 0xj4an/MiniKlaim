import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

/**
 * Trust and Safety's weekly league review (B066). Lists a closed week's
 * podiums; with --write, marks the week reviewed so its podiums count for the
 * "League podium" badges. Who runs what: Trust and Safety (read-only DB)
 * runs it without --write and posts a written sign-off with the hold list;
 * Release then runs --write with that --hold list, never before the sign-off.
 *
 * Run:  npm run league:review -- --week YYYY-MM-DD [--hold key1,key2] [--write]
 * Keys are member keys as listed (player id, or the wallet without one).
 * Env:  DATABASE_URL
 */
async function main() {
  const { createLogger } = await import("../lib/logger");
  const { markWeekReviewed, weekPodiums } = await import("../lib/league/review");
  const { weekStartOf } = await import("../lib/league/rules");
  const log = createLogger("script:league-review");

  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const week = arg("--week");
  if (!week || weekStartOf(new Date(`${week}T00:00:00Z`)) !== week) {
    log.error("--week must be a Monday, YYYY-MM-DD", { week });
    process.exit(1);
  }
  const hold = (arg("--hold") ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
  const podiums = await weekPodiums(week);
  console.log(JSON.stringify(podiums, null, 2));
  if (!process.argv.includes("--write")) {
    log.info("podiums listed (pass --write to mark the week reviewed)", {
      week,
      podiums: podiums.length,
    });
    process.exit(0);
  }
  const res = await markWeekReviewed(week, hold);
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
