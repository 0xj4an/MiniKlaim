import { createSlidingWindow } from "@/lib/net/slidingWindow";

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
 *   with a wrong one.
 */
const requests = createSlidingWindow(60 * 1000, 30);
const badCodes = createSlidingWindow(60 * 60 * 1000, 10);

export function allowLinkRedeem(ip: string, now = Date.now()): boolean {
  return badCodes.allowed(ip, now) && requests.take(ip, now);
}

export function noteBadLinkCode(ip: string, now = Date.now()): void {
  badCodes.hit(ip, now);
}

export function resetLinkRedeemRateLimit(): void {
  requests.reset();
  badCodes.reset();
}
