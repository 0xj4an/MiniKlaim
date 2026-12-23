/**
 * How often the in-memory rate limits drop the keys whose hits are all older
 * than their window. Keys are client IPs (or IP-based), and Privacy says an IP
 * used only for these limits is held in memory for up to an hour: without a
 * timed sweep a key was dropped only once a map passed 5000 entries, so an IP
 * seen once stayed until the next restart (Reviewer on #717). With it, a key
 * is gone at most SWEEP_MS after its window ends.
 */
export const SWEEP_MS = 60 * 1000;

/** Deletes the keys of `map` whose times are all at least `windowMs` old. */
export function pruneExpired(
  map: Map<string, number[]>,
  now: number,
  windowMs: number,
): void {
  for (const [k, times] of map) {
    if (times.every((t) => now - t >= windowMs)) map.delete(k);
  }
}

/**
 * Runs `prune` every SWEEP_MS for the life of the process. unref'd, so a
 * script or a test that imports a limiter still exits on its own.
 */
export function sweepEvery(prune: () => void, everyMs = SWEEP_MS): void {
  const timer = setInterval(prune, everyMs);
  (timer as { unref?: () => void }).unref?.();
}

/**
 * Per-process sliding window counter, reset on deploy. One web instance at a
 * time takes traffic for a key in practice, so this is enough to slow down a
 * script; it is not a hard security boundary.
 */
export function createSlidingWindow(windowMs: number, max: number) {
  const hits = new Map<string, number[]>();
  const recentOf = (key: string, now: number) =>
    (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  sweepEvery(() => pruneExpired(hits, Date.now(), windowMs));

  return {
    /** True while `key` has fewer than `max` hits in the window. */
    allowed(key: string, now = Date.now()): boolean {
      return recentOf(key, now).length < max;
    },
    hit(key: string, now = Date.now()): void {
      const recent = recentOf(key, now);
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 5000) pruneExpired(hits, now, windowMs);
    },
    /** allowed() then hit(), for limits that count every request. */
    take(key: string, now = Date.now()): boolean {
      if (!this.allowed(key, now)) return false;
      this.hit(key, now);
      return true;
    },
    /** The `n` keys with the most hits in the window, most first. */
    top(n: number, now = Date.now()): Array<{ key: string; hits: number }> {
      return [...hits.keys()]
        .map((key) => ({ key, hits: recentOf(key, now).length }))
        .filter((e) => e.hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .slice(0, n);
    },
    /** Keys held in memory, expired or not (for tests). */
    size(): number {
      return hits.size;
    },
    reset(): void {
      hits.clear();
    },
  };
}
