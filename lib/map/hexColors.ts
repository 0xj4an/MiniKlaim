import type { ExpressionSpecification } from "maplibre-gl";
import type { ResolvedTheme } from "@/lib/themeShared";

/**
 * One palette for every map so a color means the same thing everywhere
 * (brand manual, "Mapa y cuadras"; values from marca/files/tokens).
 *   - yours: brand orange on an ink edge
 *   - this run: the same orange, never red: a capture is yours. Pending
 *     captures stay fainter until the server agrees
 *   - reinforced this run: guard green, fill and a thick rim. Rank 2 of the
 *     top 10 is also a green fill (lib/map/topColors.ts); the thick rim and
 *     the absence of a rank number are what tell the two apart
 *   - others: rival pink, a light fill with a rival edge, territory you
 *     could take
 *   - here: a white outline on the cell under the player, no fill, so the
 *     color underneath (and whether it is already yours) stays visible
 */
export const HEX_COLORS = {
  mine: "#F2541B",
  run: "#F2541B",
  reinforced: "#0F9A72",
  others: "#D83A78",
  here: "#FFFFFF",
} as const;

/** Darkest shade at level 10 for your blocks and for other players'. */
export const LEVEL_DARK = {
  mine: "#B83C0C",
  others: "#B8285F",
} as const;

/** The ink edge of your own blocks (--mk-block-edge, light). */
export const BLOCK_EDGE = "#1B2140";

/** The same edge in dark (--mk-block-edge, dark). */
export const BLOCK_EDGE_DARK = "#0F1424";

/** Fill opacity of other players' blocks at level 1 (--mk-rival-fill). */
export const OTHERS_FILL = 0.22;

/** Rival pink in dark (--mk-rival, dark): fill and edge of others' blocks. */
export const RIVAL_DARK = "#FF5C98";

/** The same opacity in dark (--mk-rival-fill, dark). */
export const OTHERS_FILL_DARK = 0.28;

/** The ink edge of your own blocks in a theme. */
export function blockEdge(theme: ResolvedTheme): string {
  return theme === "dark" ? BLOCK_EDGE_DARK : BLOCK_EDGE;
}

/** The drop under your own blocks in dark: the orange's deep shade. */
export const BLOCK_DROP_DARK = "#B83C0C";

/** The drop under your own blocks: ink in light, deep orange in dark. */
export function blockDrop(theme: ResolvedTheme): string {
  return theme === "dark" ? BLOCK_DROP_DARK : BLOCK_EDGE;
}

/** The flag on the newest block of the run (--mk-sun). */
export const FLAG_SUN = "#FFC233";

/** Other players' fill opacity at level 1 in a theme. */
export function othersFill(theme: ResolvedTheme): number {
  return theme === "dark" ? OTHERS_FILL_DARK : OTHERS_FILL;
}

/**
 * A block's level (hex strength) as a MapLibre expression, 1-10. Rows with
 * no level (strength off, or the world list) count as level 1, so they look
 * exactly as before levels existed.
 */
const LEVEL: ExpressionSpecification = [
  "max",
  1,
  ["coalesce", ["get", "strength"], 1],
];

/** A number that grows from `at1` (level 1) to `at10` (level 10). */
export function levelValue(at1: number, at10: number): ExpressionSpecification {
  return ["interpolate", ["linear"], LEVEL, 1, at1, 10, at10];
}

/** A color that darkens from `at1` (level 1) to `at10` (level 10). */
export function levelColor(at1: string, at10: string): ExpressionSpecification {
  return ["interpolate", ["linear"], LEVEL, 1, at1, 10, at10];
}

/** Outline width: thicker at level 10, so a fortress reads from afar. */
export function levelLineWidth(base: number, maxed: number): ExpressionSpecification {
  return ["case", [">=", LEVEL, 10], maxed, base];
}
