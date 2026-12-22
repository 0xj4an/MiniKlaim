import { describe, expect, it } from "vitest";
import {
  LATE_CROSSING_SLACK_MS,
  LATE_MAX_BLOCKS,
  LATE_WINDOW_MS,
  declaredPending,
  idleGapCap,
  lateCrossingsOk,
  lateVerdict,
  type LateRun,
} from "@/lib/runs/lateClaims";

const NOW = new Date("2026-12-21T20:00:00Z");
const minAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

const finished = (p: Partial<LateRun> = {}): LateRun => ({
  endedAt: minAgo(10),
  autoClosedAt: null,
  lastClaimAt: minAgo(12),
  startedAt: minAgo(60),
  declaredMode: "foot",
  lateAllowance: 40,
  lateClaims: 0,
  ...p,
});

describe("lateVerdict", () => {
  it("takes a finished run's declared queue, and only that many", () => {
    expect(lateVerdict(finished(), NOW)).toEqual({
      ok: true,
      remaining: 40,
      limitAt: new Date(minAgo(10).getTime() + LATE_CROSSING_SLACK_MS),
    });
    expect(lateVerdict(finished({ lateClaims: 30 }), NOW)).toMatchObject({ ok: true, remaining: 10 });
    expect(lateVerdict(finished({ lateClaims: 40 }), NOW)).toEqual({ ok: false, reason: "cap" });
  });

  it("a finish that declared no queue takes nothing late", () => {
    expect(lateVerdict(finished({ lateAllowance: null }), NOW)).toEqual({ ok: false, reason: "cap" });
  });

  it("closes the window 6 h after the end", () => {
    const end = new Date(NOW.getTime() - LATE_WINDOW_MS - 1);
    expect(lateVerdict(finished({ endedAt: end }), NOW)).toEqual({ ok: false, reason: "window" });
  });

  it("an auto-closed run: window and crossings run from the close, cap from the idle gap", () => {
    const run = finished({
      endedAt: minAgo(200),
      lastClaimAt: minAgo(200),
      autoClosedAt: minAgo(60),
      lateAllowance: null,
    });
    // 140 min idle on foot at 25 km/h is about 58 km, about 3,400 blocks.
    const cap = idleGapCap(run);
    expect(cap).toBe(Math.ceil(((140 / 60) * 25 * 1000) / 17));
    // The close stamps that cap into late_allowance; crossings run up to
    // the close itself, no slack.
    const stamped = { ...run, lateAllowance: cap };
    expect(lateVerdict(stamped, NOW)).toEqual({ ok: true, remaining: cap, limitAt: minAgo(60) });
  });

  it("an auto-closed run's cap does not shrink as late batches move its last block", () => {
    const run = finished({ endedAt: minAgo(200), lastClaimAt: minAgo(200), autoClosedAt: minAgo(60), lateAllowance: 590 });
    // 560 blocks in, the last of them crossed 61 min ago: 30 still to come.
    const drained = { ...run, lastClaimAt: minAgo(61), lateClaims: 560 };
    expect(lateVerdict(drained, NOW)).toMatchObject({ ok: true, remaining: 30 });
  });

  it("caps any run at LATE_MAX_BLOCKS, also a plane", () => {
    const run = finished({ autoClosedAt: minAgo(1), lastClaimAt: minAgo(600), declaredMode: "plane" });
    expect(idleGapCap(run)).toBe(LATE_MAX_BLOCKS);
  });
});

describe("lateCrossingsOk", () => {
  const base = { now: NOW, lastAt: minAgo(100), limitAt: minAgo(60) };
  const ago = (m: number) => m * 60_000;

  it("takes blocks crossed after the last block and up to the limit", () => {
    expect(lateCrossingsOk({ ...base, ages: [ago(99), ago(80), ago(60)] })).toBe(true);
  });

  it("refuses any block crossed at or before the last block", () => {
    expect(lateCrossingsOk({ ...base, ages: [ago(100), ago(80)] })).toBe(false);
    expect(lateCrossingsOk({ ...base, ages: [ago(200)] })).toBe(false);
  });

  it("refuses any block crossed after the limit, or with no age", () => {
    expect(lateCrossingsOk({ ...base, ages: [ago(80), ago(59)] })).toBe(false);
    expect(lateCrossingsOk({ ...base, ages: [ago(80), undefined] })).toBe(false);
  });
});

describe("declaredPending", () => {
  it("takes a whole count, bounded", () => {
    expect(declaredPending(12)).toBe(12);
    expect(declaredPending(0)).toBe(0);
    expect(declaredPending(10 ** 9)).toBe(LATE_MAX_BLOCKS);
  });
  it("ignores anything else", () => {
    for (const v of [undefined, null, -1, 1.5, "12", Number.NaN]) expect(declaredPending(v)).toBeNull();
  });
});
