import { describe, expect, it } from "vitest";
import { linePath, seriesMax, sliceRange, type HistoryDay } from "./historySeries";

const day = (i: number, v: number): HistoryDay => ({
  day: `2026-12-${String(i + 1).padStart(2, "0")}`,
  v,
});

describe("sliceRange", () => {
  const days = Array.from({ length: 120 }, (_, i) => day(i % 28, i));

  it("keeps the last N days", () => {
    expect(sliceRange(days, "30")).toHaveLength(30);
    expect(sliceRange(days, "30")[29].v).toBe(119);
    expect(sliceRange(days, "90")[0].v).toBe(30);
  });

  it("keeps short histories whole", () => {
    expect(sliceRange(days.slice(0, 10), "90")).toHaveLength(10);
  });

  // The test months before launch flattened the whole chart.
  it("starts all at the public launch", () => {
    const mixed = ["2026-06-17", "2026-10-06", "2026-10-07", "2026-10-08"].map((d) => ({ day: d }));
    expect(sliceRange(mixed, "all").map((d) => d.day)).toEqual(["2026-10-07", "2026-10-08"]);
  });
});

describe("linePath", () => {
  it("draws zero at the bottom and the max at the top", () => {
    const { line } = linePath([0, 10, 5], 10, 100, 50);
    expect(line).toBe("M0.00,50.00L50.00,0.00");
  });

  // Today is a partial day: it must not read as a drop on the solid line.
  it("splits the last point into a dashed segment", () => {
    const { partial } = linePath([0, 10, 5], 10, 100, 50);
    expect(partial).toBe("M50.00,0.00L100.00,25.00");
  });

  it("keeps the last point solid when the day is complete", () => {
    const { line, partial } = linePath([0, 10, 5], 10, 100, 50, false);
    expect(line).toBe("M0.00,50.00L50.00,0.00L100.00,25.00");
    expect(partial).toBeNull();
  });

  it("closes the area along the baseline", () => {
    const { area } = linePath([4, 8], 8, 10, 20);
    expect(area).toBe("M0.00,20L0.00,10.00L10.00,0.00L10.00,20Z");
  });

  it("survives an all-zero series", () => {
    const { line } = linePath([0, 0, 0], 0, 100, 50);
    expect(line).toBe("M0.00,50.00L50.00,50.00");
  });

  // A cohort whose day 30 has not come yet has no rate: no line, not zero.
  it("breaks the line on empty days", () => {
    const { line, partial } = linePath([2, null, 4, 4, null], 4, 40, 10, false);
    expect(line).toBe("M0.00,5.00M20.00,0.00L30.00,0.00");
    expect(partial).toBeNull();
  });
});

describe("seriesMax", () => {
  it("ignores empty days", () => {
    expect(seriesMax([null, 0.2, null, 0.5])).toBe(0.5);
    expect(seriesMax([null, null])).toBe(0);
  });
});
