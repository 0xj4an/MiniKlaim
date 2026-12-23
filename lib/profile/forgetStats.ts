import { forgetDisplayBadgeStats } from "@/lib/onchain/displayBadgeStats";
import { addressesForPlayer } from "@/lib/players";
import { forgetUserStats } from "@/lib/profile/userStats";
import { createLogger } from "@/lib/logger";

const log = createLogger("stats:forget");

function forget(wallet: string) {
  forgetUserStats(wallet);
  forgetDisplayBadgeStats(wallet);
}

/**
 * After a finished run, drop the kept stats (B090b) of the wallet that ran
 * at once, then of the player's other linked wallets, whose figures count
 * the run too. Never throws: the run is saved either way, and a copy left
 * behind is at most a minute old.
 */
export async function forgetPlayerStats(wallet: string): Promise<void> {
  forget(wallet);
  try {
    for (const w of await addressesForPlayer(wallet)) forget(w);
  } catch (err) {
    log.warn("linked wallets not cleared", { error: String(err) });
  }
}
