import type { Address } from "viem";
import { type BadgeStats, computeBadgeStats } from "@/lib/onchain/badgeEligibility";
import { processShared } from "@/lib/processShared";
import { createSharedCache } from "@/lib/sharedCache";

/**
 * Badge stats for display, kept a minute per player, with one build per
 * player in flight (B090). The challenge card asked for them on every load
 * and on every retry of a 503, and each build runs about 15 queries at once
 * against a pool of 10: two or three players together filled the pool, the
 * build ran past its budget and the route answered 503 (15 in 48 h on 12-23,
 * also slowing /api/users/[address], Sentry MINIKLAIM-3J). A retry now joins
 * the build already running instead of starting another.
 *
 * Display only. Claims and sponsored mints keep calling computeBadgeStats
 * (computeEligibleBadgeIds), which reads fresh every time.
 */
const DISPLAY_STATS_TTL_MS = 60_000;
// On globalThis: the finish route clears it and the card reads it, from
// different copies of this module in a production build (lib/processShared).
const displayStats = processShared("displayBadgeStats", () =>
  createSharedCache<BadgeStats>(DISPLAY_STATS_TTL_MS),
);

export function displayBadgeStats(
  player: Address,
  linked?: string[],
): Promise<BadgeStats> {
  const lower = player.toLowerCase();
  return displayStats.get(lower, () => computeBadgeStats(lower as Address, linked));
}

/** Drop a player's kept copy after a finished run (see forgetUserStats). */
export function forgetDisplayBadgeStats(player: string): void {
  displayStats.clear(player.toLowerCase());
}

/** Tests only. */
export function clearDisplayBadgeStats(): void {
  displayStats.clear();
}
