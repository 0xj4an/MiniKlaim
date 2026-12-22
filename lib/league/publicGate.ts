/**
 * When the leagues open to everyone. Weeks are still built from
 * FIRST_LEAGUE_WEEK (2026-12-28), so T&S can replay the groups, but before
 * this instant /api/league/* answers 404 to anyone not in
 * LEAGUE_PREVIEW_ADDRESSES (Engineering Lead, 2026-12-22).
 */
export const LEAGUE_PUBLIC_FROM = new Date("2027-01-04T00:00:00Z");

/**
 * Wallets that see the leagues before LEAGUE_PUBLIC_FROM: a comma or space
 * separated list in LEAGUE_PREVIEW_ADDRESSES, read per request like
 * MINIPAY_LINK_REDEEM so it changes with a restart, not a rebuild. Empty or
 * unset means nobody.
 */
export function previewAddresses(
  raw: string | undefined = process.env.LEAGUE_PREVIEW_ADDRESSES,
): Set<string> {
  return new Set(
    (raw ?? "")
      .split(/[\s,]+/)
      .map((a) => a.trim().toLowerCase())
      .filter((a) => /^0x[0-9a-f]{40}$/.test(a)),
  );
}

/** Whether this wallet (or an anonymous caller, null) may see the leagues now. */
export function leagueVisible(
  address: string | null,
  now: Date = new Date(),
  raw: string | undefined = process.env.LEAGUE_PREVIEW_ADDRESSES,
): boolean {
  if (now.getTime() >= LEAGUE_PUBLIC_FROM.getTime()) return true;
  if (!address) return false;
  return previewAddresses(raw).has(address.toLowerCase());
}
