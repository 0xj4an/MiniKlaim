/**
 * One shared, short-lived copy of an expensive read, with the in-flight
 * request deduplicated.
 *
 * The world-hex route has had this shape since the list grew past a few MB;
 * this is the same thing extracted so other heavy reads can use it. It is
 * per-process, so with more than one container each keeps its own copy:
 * fine for a value that may lag by its TTL, wrong for anything that must be
 * consistent between replicas.
 *
 * Two callers arriving together share one load: without that, a cold cache
 * under traffic runs the expensive query once per request instead of once.
 */
export type SharedCache<T> = {
  get: (key: string, load: () => Promise<T>) => Promise<T>;
  /** Drop an entry, or the whole cache when no key is given. Tests use this. */
  clear: (key?: string) => void;
  size: () => number;
};

export type SharedCacheOptions<T = unknown> = {
  /**
   * Serve an expired value right away and refresh it in the background, so
   * one unlucky request per TTL does not pay the whole build. Opt in: it
   * widens how stale an answer can be to the TTL plus one build, and it only
   * makes sense where a slightly old value is better than a slow one.
   */
  serveStaleWhileRevalidating?: boolean;
  /**
   * With serveStaleWhileRevalidating: whether this expired value may still be
   * served, given how old it is. False makes the caller wait for the rebuild
   * as without the option. For values that must not outlive an event, such
   * as a challenge closing, or must not stay stale for long while every
   * rebuild fails.
   */
  canServeStale?: (value: T, ageMs: number) => boolean;
  /**
   * With serveStaleWhileRevalidating: how long an entry is kept after it
   * expires, so the periodic sweep does not drop copies that may still be
   * served stale. Without it the sweep removes every expired entry, and
   * with many keys most stale copies went before their window (QA on 783:
   * the sweep runs every 256 builds). Should match the canServeStale limit.
   */
  keepStaleMs?: number;
};

/** Entries added between sweeps of expired ones. */
const SWEEP_EVERY = 256;

export function createSharedCache<T>(
  ttlMs: number,
  options: SharedCacheOptions<T> = {},
): SharedCache<T> {
  const cache = new Map<string, { value: T; at: number }>();
  const inflight = new Map<string, Promise<T>>();
  // Bumped by clear(key), and `epoch` by clear(): a load that started before
  // a clear must not write its older value back after it (QA on 684: a stats
  // read in flight while a run finished kept the old figures another minute).
  // Never swept: a load dropped from `inflight` by clear(key) may still be
  // running, and a reset generation would let it write. One small number per
  // cleared key, until the next restart.
  const gens = new Map<string, number>();
  let epoch = 0;
  let added = 0;
  const genOf = (key: string) => `${epoch}:${gens.get(key) ?? 0}`;

  return {
    async get(key, load) {
      const now = Date.now();
      const hit = cache.get(key);
      if (hit && now - hit.at < ttlMs) return hit.value;
      // The expired entry this caller may get instead of waiting, if any.
      const stale =
        hit &&
        options.serveStaleWhileRevalidating &&
        (options.canServeStale?.(hit.value, now - hit.at) ?? true)
          ? hit
          : null;

      const running = inflight.get(key);
      if (running) {
        // A stale value beats waiting for someone else's build.
        if (stale) return stale.value;
        return running;
      }

      const gen = genOf(key);
      const started: Promise<T> = load()
        .then((value) => {
          // Cleared while loading: hand the value to who asked, keep nothing.
          if (genOf(key) !== gen) return value;
          const at = Date.now();
          cache.set(key, { value, at });
          // Per-player caches (B090, B090b) get a key per wallet: drop the
          // expired ones now and then so the map does not grow until the
          // next restart. A single-key cache only meets its own fresh entry.
          if (++added % SWEEP_EVERY === 0) {
            const keep =
              ttlMs + (options.serveStaleWhileRevalidating ? (options.keepStaleMs ?? 0) : 0);
            for (const [k, e] of cache) if (at - e.at >= keep) cache.delete(k);
          }
          return value;
        })
        .finally(() => {
          // Always cleared, including on a rejection, so a failed load does
          // not pin every later caller to the same error. Only its own entry:
          // after a clear, a newer load may already hold the key.
          if (inflight.get(key) === started) inflight.delete(key);
        });
      inflight.set(key, started);

      if (stale) {
        // Nobody is awaiting `started` in this branch, so a rejection would
        // otherwise surface as an unhandled rejection and take the process
        // down. The next caller runs the load again and sees the error then.
        started.catch(() => {});
        return stale.value;
      }
      return started;
    },
    clear(key) {
      if (key === undefined) {
        cache.clear();
        inflight.clear();
        gens.clear();
        epoch++;
        return;
      }
      cache.delete(key);
      inflight.delete(key);
      gens.set(key, (gens.get(key) ?? 0) + 1);
    },
    size: () => cache.size,
  };
}
