import { SWEEP_MS, sweepEvery } from "@/lib/net/slidingWindow";

/**
 * Per-process token bucket: `ratePerSec` requests a second on average, with
 * up to `burst` at once. A key that has been idle long enough to refill is
 * dropped by a timed sweep (same Privacy promise as the sliding windows: an
 * IP used only for a limit stays in memory for at most an hour).
 */
export function createTokenBucket(ratePerSec: number, burst: number) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const refillMs = (burst / ratePerSec) * 1000;
  const prune = (now: number) => {
    for (const [k, b] of buckets) if (now - b.at >= refillMs) buckets.delete(k);
  };
  sweepEvery(() => prune(Date.now()), SWEEP_MS);

  return {
    /**
     * Takes one token for `key`. `ok` false means over the limit, and
     * `retryAfterMs` says when the next token is due.
     */
    take(key: string, now = Date.now()): { ok: boolean; retryAfterMs: number } {
      const b = buckets.get(key);
      const tokens = b
        ? Math.min(burst, b.tokens + ((now - b.at) * ratePerSec) / 1000)
        : burst;
      if (tokens >= 1) {
        buckets.set(key, { tokens: tokens - 1, at: now });
        if (buckets.size > 10_000) prune(now);
        return { ok: true, retryAfterMs: 0 };
      }
      buckets.set(key, { tokens, at: now });
      return { ok: false, retryAfterMs: Math.ceil(((1 - tokens) / ratePerSec) * 1000) };
    },
    /** Keys held in memory (tests). */
    size: () => buckets.size,
    reset: () => buckets.clear(),
  };
}
