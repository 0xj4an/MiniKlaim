import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();

/**
 * Check a league week before its review (lib/league/check.ts). Read only.
 * Lists players seated more than once, seats under a stale key (linked
 * wallets not counted), and experienced players seated as novices. Exits 2
 * when anything is listed, so the review stops until it is fixed or held.
 *
 * Run:  npx tsx scripts/league-check.ts --week YYYY-MM-DD [--blocks 1000]
 * Env:  DATABASE_URL
 */
async function main() {
  const { createLogger } = await import("../lib/logger");
  const { checkWeek, EXPERIENCED_BLOCKS } = await import("../lib/league/check");
  const { weekStartOf } = await import("../lib/league/rules");
  const log = createLogger("script:league-check");

  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const week = arg("--week");
  if (!week || weekStartOf(new Date(`${week}T00:00:00Z`)) !== week) {
    log.error("--week must be a Monday, YYYY-MM-DD", { week });
    process.exit(1);
  }
  const blocks = Number(arg("--blocks") ?? EXPERIENCED_BLOCKS);
  const res = await checkWeek(week, { experiencedBlocks: blocks });
  console.log(JSON.stringify(res, null, 2));
  const flagged =
    res.duplicateSeats.length + res.staleKeys.length + res.experiencedNovices.length;
  log.info(flagged ? "week has findings" : "week is clean", {
    week,
    seats: res.seats,
    duplicateSeats: res.duplicateSeats.length,
    staleKeys: res.staleKeys.length,
    experiencedNovices: res.experiencedNovices.length,
  });
  process.exit(flagged ? 2 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
