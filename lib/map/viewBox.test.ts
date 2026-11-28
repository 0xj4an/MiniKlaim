import { describe, expect, it } from "vitest";
import {
  boundsInside,
  growBounds,
  parseViewBox,
  viewBoxUrl,
} from "./viewBox";

describe("parseViewBox", () => {
  it("reads a box and a dot zoom", () => {
    expect(parseViewBox("3.3,6.4,3.5,6.6", "12.4")).toEqual({
      box: { west: 3.3, south: 6.4, east: 3.5, north: 6.6 },
      dotZoom: 12.4,
    });
  });
  it("asks for every block at the dot zoom and above", () => {
    expect(parseViewBox("3.3,6.4,3.5,6.6", "14")?.dotZoom).toBeNull();
  });
  it("accepts a view across the antimeridian", () => {
    expect(parseViewBox("150,-10,210,10", "4")).not.toBeNull();
  });
  it("refuses what is not a box", () => {
    expect(parseViewBox("1,2,3", "12")).toBeNull();
    expect(parseViewBox("a,b,c,d", "12")).toBeNull();
    expect(parseViewBox("3,7,4,6", "12")).toBeNull();
    expect(parseViewBox("4,6,3,7", "12")).toBeNull();
    expect(parseViewBox("3,-95,4,6", "12")).toBeNull();
    expect(parseViewBox("3,6,4,7", null)).toBeNull();
    expect(parseViewBox("3,6,4,7", "99")).toBeNull();
  });
});

describe("view box helpers", () => {
  const view = { west: 3, south: 6, east: 4, north: 7 };
  it("grows each side by a share of the view", () => {
    expect(growBounds(view, 0.5)).toEqual({ west: 2.5, south: 5.5, east: 4.5, north: 7.5 });
  });
  it("keeps latitudes real when growing", () => {
    const g = growBounds({ west: 0, south: -89, east: 1, north: 89 }, 0.5);
    expect(g.south).toBe(-90);
    expect(g.north).toBe(90);
  });
  it("tells a view inside the box from one that left it", () => {
    const box = growBounds(view, 0.5);
    expect(boundsInside(view, box)).toBe(true);
    expect(boundsInside({ ...view, east: 4.6 }, box)).toBe(false);
  });
  it("builds the request, with the viewer only when it is an address", () => {
    const url = viewBoxUrl(view, 12.345, "0x00000000000000000000000000000000000000A1");
    expect(url).toBe(
      "/api/hexes?bbox=3.00000,6.00000,4.00000,7.00000&z=12.35&me=0x00000000000000000000000000000000000000a1",
    );
    expect(viewBoxUrl(view, 15, "nope")).toBe(
      "/api/hexes?bbox=3.00000,6.00000,4.00000,7.00000&z=15.00",
    );
  });
});
