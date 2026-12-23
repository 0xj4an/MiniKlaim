/**
 * Season 1 "Conquista" (B105, planes/B105-season-1-conquista.md): Fri
 * 2027-01-01 00:00Z to Sun 2027-01-31 23:59Z. Before SEASON_PUBLIC_FROM the
 * season stays hidden (its badge group too), except for preview wallets, the
 * same pattern as LEAGUE_PUBLIC_FROM.
 */
export const SEASON_PUBLIC_FROM = new Date("2027-01-01T00:00:00Z");

/** The season closes here (Mon 2027-02-01 00:00Z); its badges count only after. */
export const SEASON_CLOSES_AT = new Date("2027-02-01T00:00:00Z");

/**
 * Wallets that see the season before SEASON_PUBLIC_FROM: a comma or space
 * separated list in SEASON_PREVIEW_ADDRESSES, read per request. Empty or
 * unset means nobody.
 */
export function seasonPreviewAddresses(
  raw: string | undefined = process.env.SEASON_PREVIEW_ADDRESSES,
): Set<string> {
  return new Set(
    (raw ?? "")
      .split(/[\s,]+/)
      .map((a) => a.trim().toLowerCase())
      .filter((a) => /^0x[0-9a-f]{40}$/.test(a)),
  );
}

/** Whether this wallet (or an anonymous caller, null) may see the season now. */
export function seasonVisible(
  address: string | null,
  now: Date = new Date(),
  raw: string | undefined = process.env.SEASON_PREVIEW_ADDRESSES,
): boolean {
  if (now.getTime() >= SEASON_PUBLIC_FROM.getTime()) return true;
  if (!address) return false;
  return seasonPreviewAddresses(raw).has(address.toLowerCase());
}
