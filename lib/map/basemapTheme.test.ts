import { describe, expect, it } from "vitest";
import { BASEMAP_THEME, darkPaintFor, lightPaintFor } from "./basemapTheme";

describe("darkPaintFor", () => {
  it("paints the background, water, parks and buildings", () => {
    expect(darkPaintFor("background", "background")).toEqual([
      { prop: "background-color", value: BASEMAP_THEME.dark.background },
    ]);
    expect(darkPaintFor("fill", "water")?.[0].value).toBe("#0B1020");
    expect(darkPaintFor("fill", "landuse_park")?.[0].value).toBe("#151C30");
    expect(darkPaintFor("fill", "building")).toEqual([
      { prop: "fill-color", value: "#161D31" },
      { prop: "fill-outline-color", value: "#222B45" },
    ]);
  });
  it("tells major roads, minor roads and casings apart", () => {
    expect(darkPaintFor("line", "highway_motorway")?.[0].value).toBe("#222B45");
    expect(darkPaintFor("line", "highway_minor")?.[0].value).toBe("#1C2338");
    expect(darkPaintFor("line", "highway_major_casing")?.[0].value).toBe("#121829");
  });
  it("gives labels the sub color on a map halo", () => {
    expect(darkPaintFor("symbol", "place_city")).toEqual([
      { prop: "text-color", value: "#9AA4BD" },
      { prop: "text-halo-color", value: "#121829" },
    ]);
  });
});

describe("lightPaintFor", () => {
  it("sets the background, white roads and label text only", () => {
    expect(lightPaintFor("background", "background")?.[0].value).toBe("#EEF1F4");
    expect(lightPaintFor("line", "highway_minor")?.[0].value).toBe("#FFFFFF");
    expect(lightPaintFor("line", "highway_minor_casing")).toBeNull();
    expect(lightPaintFor("fill", "water")).toBeNull();
    expect(lightPaintFor("symbol", "place_city")?.[0].value).toBe("#566074");
  });
});
