import { describe, expect, it } from "vitest";
import {
  type Mission,
  type MissionRun,
  missionProgress,
  missionsDone,
  parseMissions,
  parseMissionSpec,
} from "./missions";

const run = (blocks: number, at: string, timeZone: string | null = "UTC"): MissionRun => ({
  blocks,
  endedAt: new Date(at),
  timeZone,
});

const THIRD_STEP: Mission[] = [
  { kind: "runs", count: 5, minBlocks: 10 },
  { kind: "bestRun", blocks: 100 },
  { kind: "days", count: 3 },
];

describe("parseMissionSpec", () => {
  it("reads every kind", () => {
    expect(parseMissionSpec("runs:5x10, best:100,days:3,blocks:200")).toEqual([
      { kind: "runs", count: 5, minBlocks: 10 },
      { kind: "bestRun", blocks: 100 },
      { kind: "days", count: 3 },
      { kind: "blocks", total: 200 },
    ]);
  });

  it("refuses what it does not understand", () => {
    expect(() => parseMissionSpec("runs:5")).toThrow();
    expect(() => parseMissionSpec("cities:3")).toThrow();
    expect(() => parseMissionSpec("days:0")).toThrow();
    expect(() => parseMissionSpec("days:3,days:4")).toThrow();
  });
});

describe("parseMissions", () => {
  it("is empty for a challenge with none", () => {
    expect(parseMissions(null)).toEqual([]);
    expect(parseMissions([])).toEqual([]);
  });

  it("is invalid as a whole when one mission is unknown", () => {
    expect(parseMissions([{ kind: "days", count: 3 }, { kind: "cities", count: 3 }])).toBeNull();
    expect(parseMissions({ kind: "days", count: 3 })).toBeNull();
    expect(parseMissions([{ kind: "runs", count: 5 }])).toBeNull();
  });
});

describe("missionProgress", () => {
  it("counts only runs big enough", () => {
    const runs = [run(10, "2026-12-01T10:00:00Z"), run(9, "2026-12-01T12:00:00Z"), run(40, "2026-12-02T10:00:00Z")];
    expect(missionProgress([{ kind: "runs", count: 5, minBlocks: 10 }], runs)).toEqual([
      { kind: "runs", have: 2, need: 5, minBlocks: 10, done: false },
    ]);
  });

  it("takes the best run and caps it at the goal", () => {
    const runs = [run(30, "2026-12-01T10:00:00Z"), run(250, "2026-12-02T10:00:00Z")];
    expect(missionProgress([{ kind: "bestRun", blocks: 100 }], runs)).toEqual([
      { kind: "bestRun", have: 100, need: 100, done: true },
    ]);
  });

  it("cuts the day in the zone the run was played in", () => {
    // 17:00 and 19:00 UTC on 1 Dec are 22:30 on 1 Dec and 00:30 on 2 Dec in India.
    const runs = [
      run(3, "2026-12-01T17:00:00Z", "Asia/Calcutta"),
      run(3, "2026-12-01T19:00:00Z", "Asia/Calcutta"),
    ];
    expect(missionProgress([{ kind: "days", count: 3 }], runs)[0].have).toBe(2);
    expect(missionProgress([{ kind: "days", count: 3 }], runs.map((r) => ({ ...r, timeZone: null })))[0].have).toBe(1);
  });

  it("does not count a day on which nothing was captured or reinforced", () => {
    const runs = [run(0, "2026-12-01T10:00:00Z"), run(4, "2026-12-02T10:00:00Z")];
    expect(missionProgress([{ kind: "days", count: 2 }], runs)[0].have).toBe(1);
  });

  it("adds the blocks up", () => {
    const runs = [run(30, "2026-12-01T10:00:00Z"), run(45, "2026-12-02T10:00:00Z")];
    expect(missionProgress([{ kind: "blocks", total: 100 }], runs)).toEqual([
      { kind: "blocks", have: 75, need: 100, done: false },
    ]);
  });
});

describe("missionsDone", () => {
  const five = [1, 2, 3, 3, 3].map((d) => run(10, `2026-12-0${d}T10:00:00Z`));

  it("needs every mission", () => {
    expect(missionsDone(THIRD_STEP, five)).toBe(false);
    expect(missionsDone(THIRD_STEP, [...five, run(100, "2026-12-04T10:00:00Z")])).toBe(true);
  });

  it("is true for a challenge with no missions", () => {
    expect(missionsDone([], [])).toBe(true);
  });
});
