/**
 * In-memory sliding window for the link code precheck. The redeem endpoint
 * already tells a real code from a fake one, so this is hygiene against a
 * script hammering the database, not a security boundary. Per process, reset
 * on deploy, like lib/supportRateLimit.ts.
 */
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 20;
const hits = new Map<string, number[]>();

export function allowLinkCheck(key: string, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, times] of hits) {
      if (times.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

export function resetLinkCheckRateLimit(): void {
  hits.clear();
}
