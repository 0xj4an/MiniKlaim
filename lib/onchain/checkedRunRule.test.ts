import { describe, expect, it } from "vitest";
import { B024_LIVE_AT, FLIGHT_MATCH_LIVE_AT, isCheckedRun, type RunForCheck } from "./checkedRunRule";

const before = new Date("2026-12-17T21:36:51Z");
const run = (r: Partial<RunForCheck>): RunForCheck => ({
  startedAt: before,
  declaredMode: "car",
  maxSustainedKmh: 120,
  airborne: false,
  flightProof: null,
  ...r,
});

describe("isCheckedRun (B024 trimmed runs)", () => {
  it("every run since B024 counts: its blocks were trimmed while capturing", () => {
    expect(isCheckedRun(run({ startedAt: B024_LIVE_AT, declaredMode: "train", maxSustainedKmh: 312 }))).toBe(true);
  });

  it("older car, bus and moto runs count: those modes were already checked", () => {
    // mairaguna car 326, riola bus 315 (T&S 2026-12-21): the over-ceiling batches were refused then.
    expect(isCheckedRun(run({ declaredMode: "car", maxSustainedKmh: 326 }))).toBe(true);
    expect(isCheckedRun(run({ declaredMode: "bus", maxSustainedKmh: 315 }))).toBe(true);
    expect(isCheckedRun(run({ declaredMode: null, maxSustainedKmh: 400 }))).toBe(true);
  });

  it("an older train, ground plane or horse run over today's ceiling does not count", () => {
    expect(isCheckedRun(run({ declaredMode: "train", maxSustainedKmh: 312 }))).toBe(false);
    expect(isCheckedRun(run({ declaredMode: "train", maxSustainedKmh: 294 }))).toBe(false);
    expect(isCheckedRun(run({ declaredMode: "plane", maxSustainedKmh: 325 }))).toBe(false);
    expect(isCheckedRun(run({ declaredMode: "horse", maxSustainedKmh: 301 }))).toBe(false);
  });

  it("an older honest train or plane roll under the ceiling counts", () => {
    expect(isCheckedRun(run({ declaredMode: "train", maxSustainedKmh: 222 }))).toBe(true);
    expect(isCheckedRun(run({ declaredMode: "plane", maxSustainedKmh: 228 }))).toBe(true);
  });

  it("an older train, plane or horse run whose speed was never measured does not count", () => {
    expect(isCheckedRun(run({ declaredMode: "train", maxSustainedKmh: null }))).toBe(false);
    expect(isCheckedRun(run({ declaredMode: "plane", maxSustainedKmh: null }))).toBe(false);
    expect(isCheckedRun(run({ declaredMode: "horse", maxSustainedKmh: null }))).toBe(false);
    expect(isCheckedRun(run({ declaredMode: "car", maxSustainedKmh: null }))).toBe(true);
  });

  it("a declared flight with an aircraft proof since #510 counts", () => {
    const flight = { declaredMode: "plane", maxSustainedKmh: 780, airborne: true, flightProof: { icao24: "abc" } };
    expect(isCheckedRun(run({ ...flight, startedAt: FLIGHT_MATCH_LIVE_AT }))).toBe(true);
    expect(isCheckedRun(run({ ...flight, startedAt: new Date("2026-12-10T12:00:00Z") }))).toBe(false);
    expect(isCheckedRun(run({ declaredMode: "plane", maxSustainedKmh: 780, airborne: true }))).toBe(false);
  });
});
