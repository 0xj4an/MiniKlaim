import { describe, expect, it } from "vitest";
import type * as maplibregl from "maplibre-gl";
import { applyBlockTheme, bindBlockTheme, swapBlockValue } from "@/lib/map/blockTheme";
import {
  BLOCK_EDGE,
  BLOCK_EDGE_DARK,
  OTHERS_FILL,
  OTHERS_FILL_DARK,
  RIVAL_DARK,
  HEX_COLORS,
  levelValue,
} from "@/lib/map/hexColors";

describe("swapBlockValue", () => {
  it("moves the own-block edge and rival fill to dark and back", () => {
    const line = ["case", ["get", "isMine"], BLOCK_EDGE, "#123456"];
    const fill = ["case", ["get", "isRun"], 0.5, levelValue(OTHERS_FILL, 0.6)];
    const dLine = swapBlockValue(line, "dark");
    const dFill = swapBlockValue(fill, "dark");
    expect(dLine).toEqual(["case", ["get", "isMine"], BLOCK_EDGE_DARK, "#123456"]);
    expect(dFill).toEqual(["case", ["get", "isRun"], 0.5, levelValue(OTHERS_FILL_DARK, 0.6)]);
    expect(swapBlockValue(dLine, "light")).toEqual(line);
    expect(swapBlockValue(dFill, "light")).toEqual(fill);
  });

  it("moves the rival pink to dark and back", () => {
    expect(swapBlockValue(HEX_COLORS.others, "dark")).toBe(RIVAL_DARK);
    expect(swapBlockValue(RIVAL_DARK, "light")).toBe(HEX_COLORS.others);
  });

  it("leaves other values alone", () => {
    expect(swapBlockValue(0.55, "dark")).toBe(0.55);
    expect(swapBlockValue("#F2541B", "dark")).toBe("#F2541B");
    expect(swapBlockValue(BLOCK_EDGE, "light")).toBe(BLOCK_EDGE);
  });
});

/** A map with one GeoJSON block layer whose source is still loading. */
function loadingMap() {
  const paint: Record<string, unknown> = {
    "line-color": ["case", ["get", "isMine"], BLOCK_EDGE, HEX_COLORS.others],
  };
  const handlers: Array<() => void> = [];
  const map = {
    isStyleLoaded: () => false,
    getStyle: () => ({
      version: 8,
      sources: { blocks: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
      layers: [{ id: "blocks-line", type: "line", source: "blocks" }],
    }),
    getPaintProperty: (_id: string, prop: string) => paint[prop],
    setPaintProperty: (_id: string, prop: string, value: unknown) => {
      paint[prop] = value;
    },
    on: (_event: string, fn: () => void) => {
      handlers.push(fn);
    },
  };
  return { map: map as unknown as maplibregl.Map, paint, fire: () => handlers.forEach((h) => h()) };
}

describe("applyBlockTheme on first load", () => {
  it("paints dark while the source is still loading", () => {
    const { map, paint } = loadingMap();
    applyBlockTheme(map, "dark");
    expect(paint["line-color"]).toEqual(["case", ["get", "isMine"], BLOCK_EDGE_DARK, RIVAL_DARK]);
  });

  it("repaints a layer added after binding, on the next styledata", () => {
    const { map, paint, fire } = loadingMap();
    bindBlockTheme(map, () => "dark");
    paint["line-color"] = BLOCK_EDGE;
    fire();
    expect(paint["line-color"]).toBe(BLOCK_EDGE_DARK);
  });
});

describe("swapBlockValue top-10 colors", () => {
  it("reads the dark field in dark and back", () => {
    const light = ["case", ["!=", ["get", "topColor"], ""], ["get", "topColor"], "#52525b"];
    const dark = swapBlockValue(light, "dark");
    expect(dark).toEqual(["case", ["!=", ["get", "topColorDark"], ""], ["get", "topColorDark"], "#52525b"]);
    expect(swapBlockValue(dark, "light")).toEqual(light);
  });
});

describe("applyBlockTheme drop layers", () => {
  it("paints the drop deep orange in dark and ink in light", () => {
    const paint: Record<string, unknown> = { "line-color": BLOCK_EDGE };
    const map = {
      getStyle: () => ({
        version: 8,
        sources: { blocks: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
        layers: [{ id: "claimed-hex-drop", type: "line", source: "blocks" }],
      }),
      getPaintProperty: (_id: string, prop: string) => paint[prop],
      setPaintProperty: (_id: string, prop: string, value: unknown) => {
        paint[prop] = value;
      },
    } as unknown as maplibregl.Map;
    applyBlockTheme(map, "dark");
    expect(paint["line-color"]).toBe("#B83C0C");
    applyBlockTheme(map, "light");
    expect(paint["line-color"]).toBe(BLOCK_EDGE);
  });
});
