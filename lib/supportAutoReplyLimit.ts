import { pruneExpired, sweepEvery } from "@/lib/net/slidingWindow";

/**
 * Limits on the support auto-reply. The address comes from the form, so
 * without them anyone could make support@miniklaim.fun mail any inbox:
 * QA got 20 of 20 auto-replies to one address by changing the wallet or the
 * IP (#550). The ticket itself is still accepted when a limit is hit; only
 * the auto-reply is skipped.
 *
 * In memory per process, like lib/supportRateLimit.ts: resets on deploy, and
 * each container counts on its own, so the real ceilings are at most twice
 * these. Enough to keep the domain from being a spam relay.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const AUTO_REPLY_LIMITS = {
  /** Per recipient address. */
  recipientPerHour: 3,
  recipientPerDay: 5,
  /** Per client IP, whatever address it types. */
  ipPerHour: 5,
  /** All auto-replies together. Normal days have a handful of tickets. */
  globalPerDay: 200,
} as const;

const byRecipient = new Map<string, number[]>();
const byIp = new Map<string, number[]>();
let global: number[] = [];

/**
 * One inbox, however it is written: lowercase, and for the domains that
 * ignore them, no "+tag" and no dots in the local part.
 */
export function recipientKey(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 1) return lower;
  let local = lower.slice(0, at);
  const domain = lower.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    return `${local.replace(/\./g, "")}@gmail.com`;
  }
  return `${local}@${domain}`;
}

function recent(times: number[] | undefined, now: number, window: number) {
  return (times ?? []).filter((t) => now - t < window);
}

export type AutoReplyBlock = "recipient" | "ip" | "global";

/**
 * Whether an auto-reply to `email` from `ip` may go out now. Counts it only
 * when it may, so a refused one does not use up the others' allowance.
 */
export function allowAutoReply(
  email: string,
  ip: string,
  now = Date.now(),
): { ok: true } | { ok: false; why: AutoReplyBlock } {
  const to = recipientKey(email);
  const toTimes = recent(byRecipient.get(to), now, DAY);
  const ipTimes = recent(byIp.get(ip), now, HOUR);
  global = recent(global, now, DAY);

  const toLastHour = toTimes.filter((t) => now - t < HOUR).length;
  if (
    toLastHour >= AUTO_REPLY_LIMITS.recipientPerHour ||
    toTimes.length >= AUTO_REPLY_LIMITS.recipientPerDay
  ) {
    byRecipient.set(to, toTimes);
    return { ok: false, why: "recipient" };
  }
  if (ipTimes.length >= AUTO_REPLY_LIMITS.ipPerHour) {
    byIp.set(ip, ipTimes);
    return { ok: false, why: "ip" };
  }
  if (global.length >= AUTO_REPLY_LIMITS.globalPerDay) {
    return { ok: false, why: "global" };
  }

  toTimes.push(now);
  ipTimes.push(now);
  global.push(now);
  byRecipient.set(to, toTimes);
  byIp.set(ip, ipTimes);
  if (byRecipient.size > 5000) prune(byRecipient, now, DAY);
  if (byIp.size > 5000) prune(byIp, now, HOUR);
  return { ok: true };
}

const prune = pruneExpired;

// Timed sweep, so an IP is gone an hour after its last auto-reply even when
// the maps stay small (Privacy text, Reviewer on #717).
sweepEvery(() => {
  const now = Date.now();
  prune(byRecipient, now, DAY);
  prune(byIp, now, HOUR);
});

/** Keys held in memory per map (for tests). */
export function autoReplyLimitKeys(): { recipients: number; ips: number } {
  return { recipients: byRecipient.size, ips: byIp.size };
}

export function resetAutoReplyLimit(): void {
  byRecipient.clear();
  byIp.clear();
  global = [];
}
