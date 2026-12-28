import { createSlidingWindow } from "@/lib/net/slidingWindow";

/**
 * Limits on typed invite codes, so nobody can walk the username list with
 * them (T&S 2026-12-28). Per process and reset on deploy, like the other
 * in-memory limits (lib/net/slidingWindow.ts): enough to slow a script down.
 * - per IP: 5 tries in 10 minutes, every try counts;
 * - per player: 3 tries that did not save in 24 h.
 */
export const IP_WINDOW_MS = 10 * 60_000;
export const IP_MAX = 5;
export const PLAYER_WINDOW_MS = 24 * 3_600_000;
export const PLAYER_MAX_FAILED = 3;

const perIp = createSlidingWindow(IP_WINDOW_MS, IP_MAX);
const perPlayer = createSlidingWindow(PLAYER_WINDOW_MS, PLAYER_MAX_FAILED);

/** Counts this try against the IP; false when the IP is over its limit. */
export function takeCodeTry(ip: string, now = Date.now()): boolean {
  return perIp.take(ip, now);
}

/** False once this player has used up their failed tries. */
export function playerMayTryCode(playerId: string, now = Date.now()): boolean {
  return perPlayer.allowed(playerId, now);
}

export function noteFailedCode(playerId: string, now = Date.now()): void {
  perPlayer.hit(playerId, now);
}

export function resetCodeRateLimits(): void {
  perIp.reset();
  perPlayer.reset();
}
