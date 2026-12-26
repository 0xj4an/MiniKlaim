export const REFERRAL_SOURCES = ["x", "wa", "fb", "tg", "copy", "other"] as const;
export type ReferralSource = (typeof REFERRAL_SOURCES)[number];

/** A click older than this is not trusted as the one that brought the player (B016: 7 days). */
export const CLICK_MAX_AGE_MS = 7 * 24 * 3_600_000;
/** Phone clocks drift: a click this far ahead of the server is still "now". */
export const CLICK_CLOCK_SKEW_MS = 5 * 60_000;

/** Where the link was opened from. Missing means unknown; anything not listed is "other". */
export function referralSource(raw: unknown): ReferralSource | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (REFERRAL_SOURCES as readonly string[]).includes(s) ? (s as ReferralSource) : "other";
}

/**
 * When the link was clicked: an ISO time or epoch milliseconds, within the
 * last 7 days and not in the future. Anything else is null.
 */
export function referralClickedAt(raw: unknown, now: Date): Date | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const at = new Date(raw);
  const t = at.getTime();
  if (!Number.isFinite(t)) return null;
  if (t > now.getTime() + CLICK_CLOCK_SKEW_MS) return null;
  if (t < now.getTime() - CLICK_MAX_AGE_MS) return null;
  return at;
}
