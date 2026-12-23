import { createSlidingWindow } from "@/lib/net/slidingWindow";

/**
 * In-memory sliding window for the link code precheck. The redeem endpoint
 * already tells a real code from a fake one, so this is hygiene against a
 * script hammering the database, not a security boundary. Per process, reset
 * on deploy, like lib/supportRateLimit.ts; keys are swept a minute after
 * their last try.
 */
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 20;
const hits = createSlidingWindow(WINDOW_MS, MAX_PER_WINDOW);

export function allowLinkCheck(key: string, now = Date.now()): boolean {
  return hits.take(key, now);
}

export function linkCheckRateLimitKeys(): number {
  return hits.size();
}

export function resetLinkCheckRateLimit(): void {
  hits.reset();
}
