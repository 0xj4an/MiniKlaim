import { gridDisk, latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import { checkStartCells, parseStartCells } from "./firstCaptureRules";

const START = latLngToCell(6.5244, 3.3792, 12); // Lagos
const NEXT = gridDisk(START, 1).find((h) => h !== START)!;
const T0 = Date.parse("2030-01-01T10:00:00Z");
const run = { startedAt: new Date(T0), endedAt: new Date(T0 + 10 * 60_000), declaredMode: "foot" };
const cell = (h3: string, accuracyM: number, s: number) => ({ h3, accuracyM, ms: s * 1000 });

describe("checkStartCells (B104)", () => {
  it("takes the first block with a fix of 100 m or better as the start", () => {
    const cells = [cell(NEXT, 130, 5), cell(START, 80, 20), cell(NEXT, 35, 40)];
    expect(checkStartCells(cells, run)).toEqual({ ok: true, start: START, accuracyM: 80 });
  });

  it("needs 3 fixes over at least 30 s", () => {
    expect(checkStartCells([cell(START, 40, 0), cell(START, 40, 40)], run)).toEqual({ ok: false, reason: "too_few" });
    expect(
      checkStartCells([cell(START, 40, 0), cell(START, 40, 10), cell(START, 40, 29)], run),
    ).toEqual({ ok: false, reason: "too_short" });
  });

  it("needs one fix of 100 m or better", () => {
    const cells = [cell(START, 110, 0), cell(START, 120, 20), cell(START, 150, 40)];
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
    const raw = [...Array(25)].map((_, i) => ({ h3: START.toUpperCase(), accuracyM: 10, ms: i }));
    expect(parseStartCells(raw)).toHaveLength(20);
    expect(parseStartCells([{ h3: START }, "x", { h3: START, accuracyM: 5, ms: 0 }])).toEqual([
      { h3: START, accuracyM: 5, ms: 0 },
    ]);
    // The old absolute time field is not read any more.
    expect(parseStartCells([{ h3: START, accuracyM: 5, t: T0 }])).toEqual([]);
    expect(parseStartCells(undefined)).toBeNull();
  });

  it("never reads the phone's clock: only time since the run started counts", () => {
    // The server marked a 10 minute run; the phone clock is hours off, which
    // does not matter because the cells carry ms since the phone's own start.
    const offRun = { ...run, startedAt: new Date(T0 + 5 * 3_600_000), endedAt: new Date(T0 + 5 * 3_600_000 + 600_000) };
    expect(checkStartCells([cell(START, 40, 0), cell(START, 40, 20), cell(START, 40, 40)], offRun).ok).toBe(true);
    // Up to 2 minutes past the run's length is fine; beyond that it is not.
    const late = [cell(START, 40, 600 + 60), cell(START, 40, 600 + 90), cell(START, 40, 600 + 110)];
    expect(checkStartCells(late, run).ok).toBe(true);
    const tooLate = [cell(START, 40, 600 + 121), cell(START, 40, 600 + 150), cell(START, 40, 600 + 180)];
    expect(checkStartCells(tooLate, run)).toEqual({ ok: false, reason: "bad_cells" });
  });

  it("allows a bigger GPS jump between two weak fixes", () => {
    // About 270 m in 1 s on foot: past 100 m of jitter, inside 150 + 150 m.
    const near = latLngToCell(6.5244 + 0.00245, 3.3792, 12);
    const jump = [cell(START, 150, 0), cell(near, 150, 1), cell(START, 150, 2), cell(START, 40, 40)];
    expect(checkStartCells(jump, run)).toEqual({ ok: true, start: START, accuracyM: 40 });
    // The same jump with two good fixes is refused.
    const sharp = [cell(START, 40, 0), cell(near, 40, 1), cell(START, 40, 2), cell(START, 40, 40)];
    expect(checkStartCells(sharp, run)).toEqual({ ok: false, reason: "bad_cells" });
  });
});
