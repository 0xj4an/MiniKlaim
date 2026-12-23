import { createSlidingWindow } from "@/lib/net/slidingWindow";

/**
 * In-memory sliding window for the support form. One web instance serves the
 * app, so a per-process map is enough to stop a stuck button or a script from
 * flooding the inbox; it resets on deploy, which is fine for this purpose.
 * Keys (IP and wallet or email) are swept an hour after their last try.
 */
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 3;
const hits = createSlidingWindow(WINDOW_MS, MAX_PER_WINDOW);

export function allowSupportRequest(key: string, now = Date.now()): boolean {
  return hits.take(key, now);
}

export function supportRateLimitKeys(): number {
  return hits.size();
}

export function resetSupportRateLimit(): void {
  hits.reset();
}
