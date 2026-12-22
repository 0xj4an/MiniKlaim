import type * as maplibregl from "maplibre-gl";
import {
  BLOCK_EDGE,
  BLOCK_EDGE_DARK,
  blockDrop,
  HEX_COLORS,
  OTHERS_FILL,
  OTHERS_FILL_DARK,
  RIVAL_DARK,
} from "@/lib/map/hexColors";
import type { ResolvedTheme } from "@/lib/themeShared";

/**
 * Our block layers are built with the theme of the moment (blockEdge,
 * othersFill). When the theme changes, this swaps those values inside the
 * layers' paint, expressions included, without rebuilding the layers. Only
 * GeoJSON layers are touched, never the basemap.
 */
export function swapBlockValue(value: unknown, theme: ResolvedTheme): unknown {
  if (Array.isArray(value)) return value.map((v) => swapBlockValue(v, theme));
  if (typeof value === "string") {
    const up = value.toUpperCase();
    if (theme === "dark" && up === BLOCK_EDGE) return BLOCK_EDGE_DARK;
    if (theme === "light" && up === BLOCK_EDGE_DARK) return BLOCK_EDGE;
    if (theme === "dark" && up === HEX_COLORS.others) return RIVAL_DARK;
    if (theme === "light" && up === RIVAL_DARK) return HEX_COLORS.others;
    // Top-10 colors are feature data: swap which field the paint reads.
    if (theme === "dark" && value === "topColor") return "topColorDark";
    if (theme === "light" && value === "topColorDark") return "topColor";
    return value;
  }
  if (theme === "dark" && value === OTHERS_FILL) return OTHERS_FILL_DARK;
  if (theme === "light" && value === OTHERS_FILL_DARK) return OTHERS_FILL;
  return value;
}

type PaintProp = Parameters<maplibregl.Map["setPaintProperty"]>[1];

const PROPS: Record<string, PaintProp[]> = {
  fill: ["fill-color", "fill-opacity"],
  line: ["line-color"],
  circle: ["circle-color"],
  symbol: ["text-halo-color"],
};

export function applyBlockTheme(map: maplibregl.Map, theme: ResolvedTheme): void {
  // No isStyleLoaded() guard: on first load the styledata that follows our
  // addLayer comes while the GeoJSON source still loads, and that guard
  // skipped it. Reading and setting paint works then.
  let style: maplibregl.StyleSpecification | undefined;
  try {
    style = map.getStyle();
  } catch {
    return;
  }
  if (!style) return;
  for (const layer of style.layers ?? []) {
    const props = PROPS[layer.type];
    const source = "source" in layer ? layer.source : undefined;
    if (!props || typeof source !== "string") continue;
    if (style.sources?.[source]?.type !== "geojson") continue;
    if (layer.id.endsWith("-drop") && layer.type === "line") {
      const drop = blockDrop(theme);
      if (map.getPaintProperty(layer.id, "line-color") !== drop)
        map.setPaintProperty(layer.id, "line-color", drop);
      continue;
    }
    for (const prop of props) {
      const now: unknown = map.getPaintProperty(layer.id, prop);
      const next = swapBlockValue(now, theme);
      if (JSON.stringify(next) !== JSON.stringify(now)) {
        map.setPaintProperty(layer.id, prop, next);
      }
    }
  }
}

const bound = new WeakSet<maplibregl.Map>();

/**
 * Keep a map's block layers on the current theme, also the ones added later
 * (a layer added while dark is built with light values): every style change
 * runs the swap again. The swap is idempotent, so its own repaint stops there.
 */
export function bindBlockTheme(
  map: maplibregl.Map,
  getTheme: () => ResolvedTheme,
): void {
  if (bound.has(map)) return;
  bound.add(map);
  map.on("styledata", () => applyBlockTheme(map, getTheme()));
  applyBlockTheme(map, getTheme());
}
