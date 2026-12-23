import { NO_SEASON, seasonBadgeCounts, type SeasonBadgeCounts } from "@/lib/season/badgeResult";
import { SEASON_CLOSES_AT } from "@/lib/season/publicGate";

/**
 * Season stats for badges 103-104 of the player behind `wallets`. Zero
 * before the season closes (SEASON_CLOSES_AT, 2027-02-01 00:00Z) whatever
 * the result says, so nothing mints while the season is still running; after
 * it, only results T&S reviewed count (lib/season/badgeResult.ts).
 */
export async function seasonStatsFor(
  wallets: readonly string[],
  now: Date = new Date(),
  closesAt: Date = SEASON_CLOSES_AT,
): Promise<SeasonBadgeCounts> {
  if (now.getTime() < closesAt.getTime() || wallets.length === 0) return NO_SEASON;
  return seasonBadgeCounts(wallets);
}
