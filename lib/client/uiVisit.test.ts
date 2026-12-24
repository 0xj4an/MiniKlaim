import { describe, expect, it } from "vitest";
import { ScreenVisit, TAP_MAP_SIZE } from "./uiVisit";

describe("ScreenVisit", () => {
  it("sends nothing for a glance without taps", () => {
    expect(new ScreenVisit("/", 0).summary(900)).toBeNull();
  });

  it("leaves out what did not happen", () => {
    expect(new ScreenVisit("/", 0).summary(4_000)).toEqual({
      screen: "/",
      visible_sec: 4,
      taps: 0,
    });
  });

  it("counts three quick taps on one control as one burst", () => {
    const v = new ScreenVisit("/me", 1_000);
    expect(v.tap("a", 10, 10, 1_500)).toBe(false);
    expect(v.tap("a", 12, 10, 1_700)).toBe(false);
    expect(v.tap("a", 12, 11, 1_900)).toBe(true);
    expect(v.tap("a", 12, 11, 2_100)).toBe(false);
    expect(v.summary(3_000)).toMatchObject({ taps: 4, rage_taps: 1, first_tap_ms: 500 });
  });

  it("does not call slow, distant or different taps a burst", () => {
    const v = new ScreenVisit("/", 0);
    v.tap("a", 0, 0, 0);
    v.tap("a", 0, 0, 2_000);
    v.tap("a", 200, 0, 2_100);
    v.tap("b", 200, 0, 2_200);
    expect(v.summary(3_000)?.rage_taps).toBeUndefined();
  });

  it("keeps the most used controls in the map", () => {
    const v = new ScreenVisit("/", 0);
    for (let i = 0; i < TAP_MAP_SIZE + 5; i++) {
      for (let n = 0; n <= i; n++) v.tap(`c${i}`, i * 100, 0, i * 5_000 + n * 2_000);
    }
    const map = v.summary(1_000)?.tap_map ?? {};
    expect(Object.keys(map)).toHaveLength(TAP_MAP_SIZE);
    expect(map.c14).toBe(15);
    expect(map.c0).toBeUndefined();
  });

  it("reports the worst shift window and its largest element", () => {
    const v = new ScreenVisit("/me", 0);
    v.shift({ value: 0.1, at: 500, element: "small", size: 10 });
    v.shift({ value: 0.3, at: 900, element: "big", size: 99 });
    // Past the 1 s gap: another window, smaller than the first.
    v.shift({ value: 0.2, at: 4_000, element: "later", size: 500 });
    expect(v.summary(5_000)).toMatchObject({ layout_shift: 0.4, shift_el: "big" });
  });

  it("names the slowest call and counts server errors", () => {
    const v = new ScreenVisit("/run", 0);
    v.api("/api/hexes", 400, 200);
    v.api("/api/runs", 2_500.4, 504);
    v.api("/api/stats", 1_200, 200);
    expect(v.summary(5_000)).toMatchObject({
      api_errors: 1,
      slowest_api: "/api/runs",
      slowest_api_ms: 2_500,
    });
  });

  it("counts the calls of the opening and the most at once (B108)", () => {
    const v = new ScreenVisit("/", 1_000);
    // Before the stay: another screen's call.
    v.api("/api/x", 100, 200, { start: 900, end: 1_200 });
    v.api("/api/a", 500, 200, { start: 1_100, end: 1_600 });
    v.api("/api/b", 500, 200, { start: 1_200, end: 1_700 });
    v.api("/api/c", 500, 200, { start: 1_300, end: 1_800 });
    // Starts as /api/a ends: the slot is free again.
    v.api("/api/d", 500, 200, { start: 1_600, end: 2_100 });
    // Past the first 5 s of the stay.
    v.api("/api/e", 100, 200, { start: 6_500, end: 6_600 });
    expect(v.summary(8_000)).toMatchObject({ api_open_calls: 4, api_open_peak: 3 });
  });

  it("says nothing about the opening when no call was seen", () => {
    expect(new ScreenVisit("/", 0).summary(4_000)).not.toHaveProperty("api_open_calls");
  });
});
