import { createLogger } from "@/lib/logger";
import { limitKey } from "@/lib/net/clientIp";
import { createSlidingWindow } from "@/lib/net/slidingWindow";

const log = createLogger("link:redeem-limit");

/**
 * Limits for /api/link/redeem (B018). Redeem looks the code up before it
 * reads the tx, so a wrong code costs the caller nothing: with 8 hex chars
 * (32 bits) and a 10 min TTL, an unlimited script could keep guessing and
 * tie its own wallet to the player whose code it hits.
 *
 * - every request: 30 a minute per IP (a real phone sends at most the 5
 *   pending retries of lib/wallet/useLinkRedeem.ts per link);
 * - wrong or expired codes: 10 an hour per IP. The code is already checked
 *   by /api/link/check before the tx, so a real phone almost never gets here
 *   with a wrong one;
 * - wrong codes from everyone together: 300 an hour, against guessing spread
 *   over many addresses. Reaching it is reported to Sentry once an hour.
 *
 * IPv6 counts per /64 (limitKey).
 */
const requests = createSlidingWindow(60 * 1000, 30);
const badCodes = createSlidingWindow(60 * 60 * 1000, 10);
const HOUR_MS = 60 * 60 * 1000;
export const GLOBAL_BAD_CODES_PER_HOUR = 300;
const allBadCodes = createSlidingWindow(HOUR_MS, GLOBAL_BAD_CODES_PER_HOUR);
const ALL = "*";
let reportedAt = 0;

export function allowLinkRedeem(ip: string, now = Date.now()): boolean {
  const key = limitKey(ip);
  if (!allBadCodes.allowed(ALL, now)) {
    reportCeiling(now);
    return false;
  }
  return badCodes.allowed(key, now) && requests.take(key, now);
}

export function noteBadLinkCode(ip: string, now = Date.now()): void {
  badCodes.hit(limitKey(ip), now);
  allBadCodes.hit(ALL, now);
}

function reportCeiling(now: number) {
  if (now - reportedAt < HOUR_MS) return;
  reportedAt = now;
  log.warn("link redeem paused: too many wrong codes", {
    perHour: GLOBAL_BAD_CODES_PER_HOUR,
  });
  void import("@sentry/nextjs")
    .then((Sentry) =>
      Sentry.captureMessage("link redeem wrong-code ceiling reached", {
        level: "warning",
        tags: { link: "redeem-ceiling" },
        fingerprint: ["link-redeem-ceiling"],
      }),
    )
    .catch(() => {
      // Sentry is not initialised outside the web service.
    });
}

export function resetLinkRedeemRateLimit(): void {
  requests.reset();
  badCodes.reset();
  allBadCodes.reset();
  reportedAt = 0;
}
