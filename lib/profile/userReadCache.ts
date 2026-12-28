import { msFromEnv } from "@/lib/deadline";
import { addressesForPlayer } from "@/lib/players";
import { processShared } from "@/lib/processShared";
import { createSharedCache } from "@/lib/sharedCache";

/**
 * GET /api/users/[address] (name, first seen, last run), kept like the
 * profile stats (PR 757). Caddy, 12-23 19:06Z to 12-24 16:30Z: 805 answers,
 * 54 at 2 s or more, and 42 of those 54 came within 30 min of the same
 * wallet's previous answer.
 *
 * Kept a minute; after that a copy up to 30 min old is answered at once while
 * a new one builds. An answer with no player ({ user: null }) is never kept,
 * so a new player who just picked a name or started a run is never told
 * they have none.
 *
 * The player's own changes clear it (forgetUserRead): a new name, a run
 * started. Per process, like the stats copy.
 */
const TTL_MS = 60_000;
const STALE_MS = msFromEnv("USER_READ_STALE_MS", 30 * 60_000);

type Answer = { user: unknown };

// On globalThis: the username, runs and link routes clear it and the user
// route reads it, from different copies of this module in a production build
// (QA on PR 762; lib/processShared).
const { cache, chainIds } = processShared("userRead", () => ({
  cache: createSharedCache<Answer>(TTL_MS, {
    serveStaleWhileRevalidating: true,
    canServeStale: (_value, ageMs) => ageMs < STALE_MS,
    keepStaleMs: STALE_MS,
  }),
  /** Chain ids seen, so a wallet's copy can be dropped on every chain. */
  chainIds: new Set<number>(),
}));

const keyOf = (wallet: string, chainId: number) =>
  `${chainId}:${wallet.toLowerCase()}`;

export async function userRead<T extends Answer>(
  wallet: string,
  chainId: number,
  build: (lower: string, chainId: number) => Promise<T>,
): Promise<T> {
  const lower = wallet.toLowerCase();
  const key = keyOf(lower, chainId);
  chainIds.add(chainId);
  const answer = (await cache.get(key, () => build(lower, chainId))) as T;
  if (answer.user === null) cache.clear(key);
  return answer;
}

/**
 * Drop the copy of this wallet and its linked wallets, on every chain. Call
 * after the player's own change (name set, run started). Never throws.
 */
export async function forgetUserRead(wallet: string): Promise<void> {
  const drop = (w: string) => {
    for (const id of chainIds) cache.clear(keyOf(w, id));
  };
  drop(wallet);
  try {
    for (const w of await addressesForPlayer(wallet)) drop(w);
  } catch {
    // The wallet that changed is cleared; linked ones catch up within the TTL.
  }
}

/** Drop every copy: after a wallet link, which changes whose name a wallet shows. */
export function forgetAllUserReads(): void {
  cache.clear();
}
