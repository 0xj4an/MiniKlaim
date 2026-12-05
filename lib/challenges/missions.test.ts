import { describe, expect, it } from "vitest";
import {
  type Mission,
  type MissionRun,
  missionProgress,
  missionsDone,
  missionsReachable,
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

  it("reads a days mission with a run size", () => {
    expect(parseMissionSpec("days:2x10,blocks:100")).toEqual([
      { kind: "days", count: 2, minBlocks: 10 },
      { kind: "blocks", total: 100 },
    ]);
    expect(parseMissions([{ kind: "days", count: 2, minBlocks: 10 }])).toEqual([
      { kind: "days", count: 2, minBlocks: 10 },
    ]);
  });

  it("refuses what it does not understand", () => {
    expect(() => parseMissionSpec("days:2x0")).toThrow();
    expect(() => parseMissionSpec("days:2x")).toThrow();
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

  it("counts a day only with a run big enough when the mission says so", () => {
    const runs = [
      run(4, "2026-12-01T10:00:00Z"),
      run(9, "2026-12-02T10:00:00Z"),
      run(12, "2026-12-02T18:00:00Z"),
      run(10, "2026-12-03T10:00:00Z"),
    ];
    expect(missionProgress([{ kind: "days", count: 3, minBlocks: 10 }], runs)).toEqual([
      { kind: "days", have: 2, need: 3, minBlocks: 10, done: false },
    ]);
    expect(missionProgress([{ kind: "days", count: 3 }], runs)[0]).toEqual({ kind: "days", have: 3, need: 3, done: true });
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

describe("missionsReachable", () => {
  const TWO_DAYS: Mission[] = [
    { kind: "days", count: 2, minBlocks: 10 },
    { kind: "blocks", total: 100 },
  ];
  const closes = new Date("2026-12-14T00:00:00Z");

  it("is always reachable without a days mission", () => {
    expect(missionsReachable(THIRD_STEP.slice(0, 2), [], new Date("2026-12-13T23:00:00Z"), closes, "UTC")).toEqual({
      ok: true,
      need: 0,
      left: 0,
    });
  });

  it("lets in someone with nothing played while two days remain", () => {
    expect(missionsReachable(TWO_DAYS, [], new Date("2026-12-12T08:00:00Z"), closes, "UTC")).toEqual({
      ok: true,
      need: 2,
      left: 2,
    });
  });

  it("refuses someone with nothing played on the last day", () => {
    expect(missionsReachable(TWO_DAYS, [], new Date("2026-12-13T08:00:00Z"), closes, "UTC")).toEqual({
      ok: false,
      need: 2,
      left: 1,
    });
  });

  it("lets in on the last day someone whose days are done", () => {
    const runs = [run(12, "2026-12-08T10:00:00Z"), run(30, "2026-12-10T10:00:00Z")];
    expect(missionsReachable(TWO_DAYS, runs, new Date("2026-12-13T23:30:00Z"), closes, "UTC").ok).toBe(true);
  });

  it("does not count today twice when today already counts", () => {
    // Played a 10+ run this Sunday morning: one more day is needed, none is left.
    const runs = [run(15, "2026-12-13T06:00:00Z")];
    expect(missionsReachable(TWO_DAYS, runs, new Date("2026-12-13T09:00:00Z"), closes, "UTC")).toEqual({
      ok: false,
      need: 1,
      left: 0,
    });
    // On Saturday the same player still has Sunday.
    const sat = [run(15, "2026-12-12T06:00:00Z")];
    expect(missionsReachable(TWO_DAYS, sat, new Date("2026-12-12T09:00:00Z"), closes, "UTC").ok).toBe(true);
  });

  it("ignores runs too small for the days mission", () => {
    const runs = [run(9, "2026-12-12T06:00:00Z")];
    expect(missionsReachable(TWO_DAYS, runs, new Date("2026-12-13T09:00:00Z"), closes, "UTC").need).toBe(2);
  });

  it("counts the days left in the player's own zone", () => {
    // 2026-12-13T20:00Z is Sunday 15:00 in Bogota and already Monday 01:30 in India,
    // but the close at 00:00Z is still Sunday 19:00 in Bogota: Bogota has 1 day left,
    // India has Monday only (05:30 at the close).
    const now = new Date("2026-12-13T20:00:00Z");
    expect(missionsReachable(TWO_DAYS, [], now, closes, "America/Bogota").left).toBe(1);
    expect(missionsReachable(TWO_DAYS, [], now, closes, "Asia/Calcutta").left).toBe(1);
    // Saturday 23:00Z: Bogota has Saturday and Sunday, India has Sunday and Monday.
    const sat = new Date("2026-12-12T23:00:00Z");
    expect(missionsReachable(TWO_DAYS, [], sat, closes, "America/Bogota").left).toBe(2);
    expect(missionsReachable(TWO_DAYS, [], sat, closes, "Asia/Calcutta").left).toBe(2);
  });
});
