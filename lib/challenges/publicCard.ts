import type { SharedCache } from "@/lib/sharedCache";

/**
 * The shared half of the challenge card (app/api/challenges/current), kept
 * here so the entry paths can drop it: after a recorded entry the pot and
 * the entrant count must not lag by the cache's TTL plus a stale copy.
 *
 * Held on globalThis because the server bundle can load this module more
 * than once (one copy per route); only globalThis is shared between them
 * (same reason as lib/map/worldList and lib/stats/analytics). It is still
 * per process: each web container keeps its own copy.
 */
const KEY = Symbol.for("miniklaim.challengePublicCard");
const holder = globalThis as unknown as Record<symbol, SharedCache<unknown> | undefined>;

export function publicCardCache<T>(make: () => SharedCache<T>): SharedCache<T> {
  return (holder[KEY] ??= make() as SharedCache<unknown>) as SharedCache<T>;
}

/** Drop the shared half in this process, so the next card read rebuilds it. */
export function forgetPublicCard(): void {
  holder[KEY]?.clear();
}
