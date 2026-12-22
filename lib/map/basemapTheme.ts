import type * as maplibregl from "maplibre-gl";
import type { ResolvedTheme } from "@/lib/themeShared";

/**
 * Basemap colors per theme (brand manual, "Mapa y cuadras"). The positron
 * style stays the source; this repaints its layers at style load and again
 * when the player's theme changes, without rebuilding the map.
 */
export const BASEMAP_THEME = {
  light: {
    background: "#EEF1F4",
    road: "#FFFFFF",
    label: "#566074",
  },
  dark: {
    background: "#121829",
    water: "#0B1020",
    green: "#151C30",
    road: "#1C2338",
    roadMajor: "#222B45",
    casing: "#121829",
    building: "#161D31",
    buildingEdge: "#222B45",
    boundary: "#263049",
    label: "#9AA4BD",
    halo: "#121829",
  },
} as const;

/**
 * The one switch for the dark basemap. When false, dark mode keeps the light
 * map under the dark app (the release fallback if the dark map is not seen
 * working on a real phone). Everything else in dark mode is unaffected.
 */
export const DARK_BASEMAP_ON = true;

type PaintProp = Parameters<maplibregl.Map["setPaintProperty"]>[1];
type Paint = { prop: PaintProp; value: string };

/** What a basemap layer gets in dark, by its type and id. Null leaves it. */
export function darkPaintFor(type: string, id: string): Paint[] | null {
  const d = BASEMAP_THEME.dark;
  const lid = id.toLowerCase();
  if (type === "background") return [{ prop: "background-color", value: d.background }];
  if (type === "fill") {
    if (/water|ocean|lake|river/.test(lid)) return [{ prop: "fill-color", value: d.water }];
    if (/building/.test(lid))
      return [
        { prop: "fill-color", value: d.building },
        { prop: "fill-outline-color", value: d.buildingEdge },
      ];
    return [{ prop: "fill-color", value: d.green }];
  }
  if (type === "line") {
    if (/water|river|stream|canal/.test(lid)) return [{ prop: "line-color", value: d.water }];
    if (/casing/.test(lid)) return [{ prop: "line-color", value: d.casing }];
    if (/motorway|trunk|primary|major/.test(lid))
      return [{ prop: "line-color", value: d.roadMajor }];
    if (/road|highway|street|minor|service|path|track|bridge|tunnel|rail|transit/.test(lid))
      return [{ prop: "line-color", value: d.road }];
    return [{ prop: "line-color", value: d.boundary }];
  }
  if (type === "symbol")
    return [
      { prop: "text-color", value: d.label },
      { prop: "text-halo-color", value: d.halo },
    ];
  return null;
}

/** What a basemap layer gets in light; everything else keeps positron's own. */
export function lightPaintFor(type: string, id: string): Paint[] | null {
  const l = BASEMAP_THEME.light;
  const lid = id.toLowerCase();
  if (type === "background") return [{ prop: "background-color", value: l.background }];
  if (
    type === "line" &&
    !/casing|water|river|boundary|admin/.test(lid) &&
    /road|highway|street|minor|service|motorway|trunk|primary|major/.test(lid)
  )
    return [{ prop: "line-color", value: l.road }];
  if (type === "symbol") return [{ prop: "text-color", value: l.label }];
  return null;
}

// The style's own paint, kept per map before the first repaint, so a layer
// that light does not set goes back to positron's value.
const originals = new WeakMap<maplibregl.Map, Map<string, unknown>>();

/**
 * Repaint the basemap layers (the vector and raster sources, plus the
 * background) for a theme. Our own layers are GeoJSON and are left alone.
 * Safe to call before the style is loaded: it does nothing then.
 */
export function applyBasemapTheme(map: maplibregl.Map, theme: ResolvedTheme): void {
  if (!map.isStyleLoaded()) return;
  const style = map.getStyle();
  if (!style) return;
  let saved = originals.get(map);
  if (!saved) {
    saved = new Map();
    originals.set(map, saved);
  }
  for (const layer of style.layers ?? []) {
    const source = "source" in layer ? layer.source : undefined;
    const srcType =
      typeof source === "string" ? style.sources?.[source]?.type : undefined;
    const basemap =
      layer.type === "background" || srcType === "vector" || srcType === "raster";
    if (!basemap || layer.type === "raster") continue;
    const wanted =
      theme === "dark" && DARK_BASEMAP_ON
        ? darkPaintFor(layer.type, layer.id)
        : lightPaintFor(layer.type, layer.id);
    // Every prop either theme touches on this layer, so light can restore.
    const touched = new Set<PaintProp>([
      ...(darkPaintFor(layer.type, layer.id) ?? []).map((p) => p.prop),
      ...(lightPaintFor(layer.type, layer.id) ?? []).map((p) => p.prop),
    ]);
    for (const prop of touched) {
      const key = `${layer.id}|${prop}`;
      if (!saved.has(key)) {
        try {
          saved.set(key, map.getPaintProperty(layer.id, prop));
        } catch {
          saved.set(key, undefined);
        }
      }
      const next = wanted?.find((p) => p.prop === prop)?.value ?? saved.get(key);
      try {
        map.setPaintProperty(layer.id, prop, next ?? null);
      } catch {
        // A layer the style declares without that property: leave it.
      }
    }
  }
}
