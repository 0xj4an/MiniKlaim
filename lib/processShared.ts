/**
 * One instance per process for module-level state that several routes share.
 *
 * A production build can load the same module once per route (QA on PR 762:
 * lib/onchain/heldBadgesCache.ts sat in three server chunks, one per route),
 * so a plain module-level cache is not shared: a route that clears it clears
 * its own copy, not the one another route reads. globalThis is shared between
 * them (same reason as lib/challenges/publicCard.ts and lib/map/worldList.ts).
 * Still per process: each web container keeps its own.
 */
const holder = globalThis as unknown as Record<symbol, unknown>;

export function processShared<T>(name: string, make: () => T): T {
  const key = Symbol.for(`miniklaim.${name}`);
  if (!(key in holder)) holder[key] = make();
  return holder[key] as T;
}
