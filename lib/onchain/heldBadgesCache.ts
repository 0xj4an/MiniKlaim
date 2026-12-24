import { msFromEnv } from "@/lib/deadline";
import type { ChainKey } from "@/lib/onchain/chains";
import { badgeIdsHeldByPlayer } from "@/lib/onchain/playerHeldBadges";
import { addressesForPlayer } from "@/lib/players";
import { processShared } from "@/lib/processShared";
import { createSharedCache } from "@/lib/sharedCache";

/**
 * The badges a player holds on one chain, as GET /api/users/[address]/badges
 * shows them, kept like the profile stats (PR 757). The read is one
 * balanceOfBatch per linked wallet; on 12-24 it took 4.3 s at Caddy's p50 of
 * slow calls, most of it in the minutes when the host's disk is busy.
 *
 * Kept a minute; after that, a copy up to 30 min old is answered at once
 * while a new one builds. Display only: the voucher and the sponsored mint
 * read the chain themselves (badgeIdsHeldByPlayerAnyChain), so a stale list
 * can never let a badge be minted twice.
 */
const HELD_TTL_MS = 60_000;
const HELD_STALE_MS = msFromEnv("HELD_BADGES_STALE_MS", 30 * 60_000);

/**
 * After the player's own claim, reads skip the kept copy for this long, so a
 * badge they just minted shows as soon as the chain has it instead of a copy
 * read before the tx landed.
 */
const FRESH_AFTER_CLAIM_MS = 5 * 60_000;

// On globalThis: the voucher and sponsor-mint routes write it and the badges
// route reads it, from different copies of this module in a production build
// (QA on PR 762; lib/processShared).
const { cache, freshUntil } = processShared("heldBadges", () => ({
  cache: createSharedCache<number[]>(HELD_TTL_MS, {
    serveStaleWhileRevalidating: true,
    canServeStale: (_value, ageMs) => ageMs < HELD_STALE_MS,
    keepStaleMs: HELD_STALE_MS,
  }),
  freshUntil: new Map<string, number>(),
}));

const keyOf = (wallet: string, chainKey: ChainKey) =>
  `${chainKey}:${wallet.toLowerCase()}`;

export function heldBadgeIds(
  wallet: string,
  chainKey: ChainKey,
): Promise<number[]> {
  const lower = wallet.toLowerCase();
  const until = freshUntil.get(lower);
  if (until !== undefined) {
    if (Date.now() < until) {
      // Drop the copy so this read builds (and waits for) a fresh one.
      cache.clear(keyOf(lower, chainKey));
    } else {
      freshUntil.delete(lower);
    }
  }
  return cache.get(keyOf(lower, chainKey), () =>
    badgeIdsHeldByPlayer(lower, chainKey),
  );
}

/**
 * Call when this player asks for a voucher or a sponsored mint: their next
 * reads, on every linked wallet, go to the chain for a few minutes. Per
 * process, like the stats copy. Never throws.
 */
export async function expectBadgeClaim(wallet: string): Promise<void> {
  const now = Date.now();
  // Drop windows that ended, so the map holds only players claiming now.
  for (const [w, end] of freshUntil) if (end <= now) freshUntil.delete(w);
  const until = now + FRESH_AFTER_CLAIM_MS;
  freshUntil.set(wallet.toLowerCase(), until);
  try {
    for (const w of await addressesForPlayer(wallet))
      freshUntil.set(w.toLowerCase(), until);
  } catch {
    // The wallet that claimed is covered; its linked wallets catch up within the TTL.
  }
}

/** Tests only. */
export function clearHeldBadges(): void {
  cache.clear();
  freshUntil.clear();
}
