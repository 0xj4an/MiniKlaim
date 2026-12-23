import { gridDisk, latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import { checkStartCells, parseStartCells } from "./firstCaptureRules";

const START = latLngToCell(6.5244, 3.3792, 12); // Lagos
const NEXT = gridDisk(START, 1).find((h) => h !== START)!;
const T0 = Date.parse("2030-01-01T10:00:00Z");
const run = { startedAt: new Date(T0), endedAt: new Date(T0 + 10 * 60_000), declaredMode: "foot" };
const cell = (h3: string, accuracyM: number, s: number) => ({ h3, accuracyM, t: T0 + s * 1000 });

describe("checkStartCells (B104)", () => {
  it("takes the first block with a fix of 50 m or better as the start", () => {
    const cells = [cell(NEXT, 80, 5), cell(START, 40, 20), cell(NEXT, 35, 40)];
    expect(checkStartCells(cells, run)).toEqual({ ok: true, start: START });
  });

  it("needs 3 fixes over at least 30 s", () => {
    expect(checkStartCells([cell(START, 40, 0), cell(START, 40, 40)], run)).toEqual({ ok: false, reason: "too_few" });
    expect(
      checkStartCells([cell(START, 40, 0), cell(START, 40, 10), cell(START, 40, 29)], run),
    ).toEqual({ ok: false, reason: "too_short" });
  });

  it("needs one fix of 50 m or better", () => {
    const cells = [cell(START, 60, 0), cell(START, 70, 20), cell(START, 90, 40)];
    expect(checkStartCells(cells, run)).toEqual({ ok: false, reason: "no_fix" });
  });

  it("refuses fixes outside the run, wrong resolution, or a jump no phone makes", () => {
    expect(checkStartCells([cell(START, 40, -5), cell(START, 40, 20), cell(START, 40, 40)], run).ok).toBe(false);
    const coarse = latLngToCell(6.5244, 3.3792, 9);
    expect(checkStartCells([cell(coarse, 40, 0), cell(coarse, 40, 20), cell(coarse, 40, 40)], run).ok).toBe(false);
    const far = latLngToCell(6.6, 3.5, 12); // about 15 km away, 20 s later, on foot
    expect(checkStartCells([cell(START, 40, 0), cell(far, 40, 20), cell(START, 40, 40)], run)).toEqual({
      ok: false,
      reason: "bad_cells",
    });
  });

  it("trips on the H3 documentation cells", () => {
    const doc = latLngToCell(37.7752, -122.4186, 12); // inside 8928308280fffff
    const cells = [cell(doc, 10, 0), cell(doc, 10, 20), cell(doc, 10, 40)];
    expect(checkStartCells(cells, run)).toEqual({ ok: false, reason: "tripwire" });
  });

  it("parses at most 20 well-formed entries and drops the rest", () => {
    const raw = [...Array(25)].map((_, i) => ({ h3: START.toUpperCase(), accuracyM: 10, t: T0 + i }));
    expect(parseStartCells(raw)).toHaveLength(20);
    expect(parseStartCells([{ h3: START }, "x", { h3: START, accuracyM: 5, t: T0 }])).toEqual([
      { h3: START, accuracyM: 5, t: T0 },
    ]);
    expect(parseStartCells(undefined)).toBeNull();
  });
});
