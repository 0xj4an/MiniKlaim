import { describe, expect, it } from "vitest";
import {
  completedWeek,
  countsForFreeTrack,
  FREE_TRACK_BUILD_GRACE_MS,
  FREE_TRACK_FROM,
  freeBuildRetryMs,
  nextFreeTier,
  readyToBuild,
} from "./rules";

const missions = [{ kind: "days", count: 3, minBlocks: 10 }];
const week = (opensAt: string, m: unknown = missions) => {
  const open = new Date(opensAt);
  return { opensAt: open, closesAt: new Date(open.getTime() + 7 * 86_400_000), missions: m };
};

describe("free weekly track", () => {
  it("starts counting at w51 and never back-fills", () => {
    expect(countsForFreeTrack(week("2026-12-14T00:00:00Z"))).toBe(false);
    expect(countsForFreeTrack(week(FREE_TRACK_FROM.toISOString()))).toBe(true);
  });

  it("needs missions: a badges-only week does not count", () => {
    expect(countsForFreeTrack(week("2027-01-18T00:00:00Z", null))).toBe(false);
    expect(countsForFreeTrack(week("2027-01-18T00:00:00Z", []))).toBe(false);
  });

  it("builds only after the close plus the grace", () => {
    const c = week("2027-01-11T00:00:00Z");
    expect(readyToBuild(c, c.closesAt)).toBe(false);
    expect(readyToBuild(c, new Date(c.closesAt.getTime() + FREE_TRACK_BUILD_GRACE_MS))).toBe(true);
  });

  it("names the next tier and how many weeks are left", () => {
    expect(nextFreeTier(0)).toEqual({ id: 95, weeks: 1, left: 1 });
    expect(nextFreeTier(2)).toEqual({ id: 96, weeks: 4, left: 2 });
    expect(nextFreeTier(51)).toEqual({ id: 99, weeks: 52, left: 1 });
    expect(nextFreeTier(52)).toBeNull();
  });

  it("waits longer after each failed build, up to an hour", () => {
    expect(freeBuildRetryMs(0)).toBe(0);
    expect(freeBuildRetryMs(1)).toBe(60_000);
    expect(freeBuildRetryMs(3)).toBe(240_000);
    expect(freeBuildRetryMs(20)).toBe(3_600_000);
  });

  it("asks for the week's badges too", () => {
    expect(completedWeek(true, [], new Set())).toBe(true);
    expect(completedWeek(true, [3, 26], new Set([3]))).toBe(false);
    expect(completedWeek(true, [3, 26], new Set([3, 26]))).toBe(true);
    expect(completedWeek(false, [], new Set())).toBe(false);
  });
});
