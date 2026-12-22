/**
 * One color per player in the top 10 of the leaderboard, painted on their
 * blocks instead of the rival pink, and shown next to their name on
 * /community. Rank 1 gets the first color. Kit tokens --mk-top-1 to 10:
 * none is mine orange, rival pink, guard green or the sun flag.
 */
export const TOP_COLORS = [
  "#2D6BE0",
  "#7A45E0",
  "#0E8FA6",
  "#B07A0A",
  "#4B8B1F",
  "#8A5A3C",
  "#1F86C9",
  "#5B4FA8",
  "#A23E48",
  "#4E6A85",
] as const;

/** The same ten in dark, by rank. */
export const TOP_COLORS_DARK = [
  "#5B8EF0",
  "#A07CF0",
  "#3BC0D6",
  "#D9A53A",
  "#7DBF4A",
  "#C08A68",
  "#5AB4EE",
  "#8C82D6",
  "#D27079",
  "#8AA3BC",
] as const;

/**
 * The dark value of a top-10 color, or "" for anything else. Block features
 * carry both (topColor, topColorDark); the map's theme swap picks the field.
 */
export function topColorDark(color: string | null | undefined): string {
  if (!color) return "";
  const i = (TOP_COLORS as readonly string[]).indexOf(color);
  return i < 0 ? "" : TOP_COLORS_DARK[i];
}

export const TOP_COLOR_COUNT = TOP_COLORS.length;

/**
 * Lowercased wallet -> color for the first 10 entries, linked wallets
 * included. Entries must be in rank order.
 */
export function topColorMap(
  entries:
    ReadonlyArray<{ address: string; linked?: string[] }> | null | undefined,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!entries) return out;
  entries.slice(0, TOP_COLOR_COUNT).forEach((entry, i) => {
    const color = TOP_COLORS[i];
    out.set(entry.address.toLowerCase(), color);
    for (const linked of entry.linked ?? [])
      out.set(linked.toLowerCase(), color);
  });
  return out;
}

/** Color for a leaderboard rank (1-based), or null outside the top 10. */
export function topColorForRank(rank: number): string | null {
  return rank >= 1 && rank <= TOP_COLOR_COUNT ? TOP_COLORS[rank - 1] : null;
}

/**
 * Leaderboard rank (1-based) for a top-10 color, or 0 for anything else.
 * The run map prints it on the block, so a color says who without the
 * player having to learn ten of them.
 */
export function rankForTopColor(color: string | null | undefined): number {
  if (!color) return 0;
  const i = (TOP_COLORS as readonly string[]).indexOf(color);
  return i < 0 ? 0 : i + 1;
}
