import type { Address } from "viem";
import { msFromEnv } from "@/lib/deadline";
import {
  type BadgeStats,
  type LifetimeBadgeStats,
  lifetimeBadgeStats,
  ownedBlockStats,
} from "@/lib/onchain/badgeEligibility";
import { addressesForPlayer } from "@/lib/players";
import { processShared } from "@/lib/processShared";
import { createSharedCache } from "@/lib/sharedCache";

/**
 * Badge stats for display on the challenge card, per player, with one build
 * per player in flight (B090).
 *
 * The lifetime part (runs, conquests, streak, weeks, crew: nine of the
 * eleven reads) is kept a minute, and after that a copy up to
 * DISPLAY_STATS_STALE_MS old (60 min) is answered at once while a new one
 * builds. On 12-24 that part was 10 of the 12 "part over budget" lines of
 * GET /api/challenges/current, and 41% of player calls built it cold
 * because the player came back more than a minute later.
 *
 * The owned-block part (blocks held, cities, countries) is read fresh on
 * every call: another player's capture lowers it without this player doing
 * anything, and nothing here would hear of it. Those are two indexed reads
 * on hexes.owner_address.
 *
 * The player's own actions drop the copy in this container: a finished run
 * (forgetPlayerStats), a claim batch and a wallet link. The other container
 * only serves while this one is down (Caddy lb_policy first), and a deploy
 * starts both empty.
 *
 * Display only. Claims and sponsored mints keep calling computeBadgeStats
 * (computeEligibleBadgeIds), which reads fresh every time.
 */
const DISPLAY_STATS_TTL_MS = 60_000;
const DISPLAY_STATS_STALE_MS = msFromEnv("DISPLAY_STATS_STALE_MS", 60 * 60_000);

/** The challenge the card showed when a copy was built. */
export type DisplayScope = { challengeId: string; closesAt: Date };

export type KeptStats = {
  stats: LifetimeBadgeStats;
  challengeId: string | null;
  /** ms epoch, null without a scope. */
  closesAt: number | null;
  /** When the build started (ms epoch). */
  builtAt: number;
};

/**
 * Whether an expired copy may be answered while a new one builds. Never one
 * older than DISPLAY_STATS_STALE_MS, and never across the challenge's close:
 * a copy built before it is rebuilt on the first read after it.
 */
export function displayStaleUsable(
  kept: KeptStats,
  ageMs: number,
  now = Date.now(),
): boolean {
  if (ageMs >= DISPLAY_STATS_STALE_MS) return false;
  if (kept.closesAt !== null && kept.builtAt < kept.closesAt && now >= kept.closesAt) {
    return false;
  }
  return true;
}

/** A copy of this challenge, not built before a close that has passed. */
function usableFor(kept: KeptStats, challengeId: string | null, now = Date.now()): boolean {
  if (kept.challengeId !== challengeId) return false;
  return !(kept.closesAt !== null && kept.builtAt < kept.closesAt && now >= kept.closesAt);
}

// On globalThis: the finish and claim routes clear it and the card reads it,
// from different copies of this module in a production build
// (lib/processShared).
const displayStats = processShared("displayBadgeStats", () =>
  createSharedCache<KeptStats>(DISPLAY_STATS_TTL_MS, {
    serveStaleWhileRevalidating: true,
    canServeStale: (kept, ageMs) => displayStaleUsable(kept, ageMs),
    // The sweep keeps copies for their whole stale window.
    keepStaleMs: DISPLAY_STATS_STALE_MS,
  }),
);

export async function displayBadgeStats(
  player: Address,
  linked?: string[],
  scope?: DisplayScope,
): Promise<BadgeStats> {
  const lower = player.toLowerCase();
  const wallets = linked ?? (await addressesForPlayer(lower));
  const want = scope?.challengeId ?? null;
  const load = async (): Promise<KeptStats> => {
    const builtAt = Date.now();
    return {
      stats: await lifetimeBadgeStats(lower, wallets),
      challengeId: want,
      closesAt: scope ? scope.closesAt.getTime() : null,
      builtAt,
    };
  };
  const lifetime = (async () => {
    const kept = await displayStats.get(lower, load);
    if (usableFor(kept, want)) return kept;
    // A copy from another challenge, or built before the close and read
    // after it, is never used, also inside its fresh minute: drop it, build.
    displayStats.clear(lower);
    return displayStats.get(lower, load);
  })();
  const [kept, owned] = await Promise.all([lifetime, ownedBlockStats(wallets)]);
  return { ...kept.stats, ...owned };
}

/** Drop a player's kept copy (finished run, claim; see forgetPlayerStats). */
export function forgetDisplayBadgeStats(player: string): void {
  displayStats.clear(player.toLowerCase());
}

/** Drop every kept copy: a wallet link changes whose stats count for whom. */
export function forgetAllDisplayBadgeStats(): void {
  displayStats.clear();
}

/** Tests only. */
export function clearDisplayBadgeStats(): void {
  displayStats.clear();
}
