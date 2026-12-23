/**
 * Per-process sliding window counter, reset on deploy. One web instance at a
 * time takes traffic for a key in practice, so this is enough to slow down a
 * script; it is not a hard security boundary.
 */
export function createSlidingWindow(windowMs: number, max: number) {
  const hits = new Map<string, number[]>();
  const recentOf = (key: string, now: number) =>
    (hits.get(key) ?? []).filter((t) => now - t < windowMs);

  return {
    /** True while `key` has fewer than `max` hits in the window. */
    allowed(key: string, now = Date.now()): boolean {
      return recentOf(key, now).length < max;
    },
    hit(key: string, now = Date.now()): void {
      const recent = recentOf(key, now);
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 5000) {
        for (const [k, times] of hits) {
          if (times.every((t) => now - t >= windowMs)) hits.delete(k);
        }
      }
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
    reset(): void {
      hits.clear();
    },
  };
}
