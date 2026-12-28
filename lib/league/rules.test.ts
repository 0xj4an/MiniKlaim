import { describe, expect, it } from "vitest";
import {
  addWeeks,
  duel,
  evenSizes,
  floorFrom,
  GROUP_MAX,
  GROUP_MIN,
  isDryRunWeek,
  isPodium,
  levelsFor,
  noviceFloorApplies,
  planGroups,
  rankGroup,
  weekBounds,
  weekStartOf,
  type Candidate,
  type ScoreRow,
} from "@/lib/league/rules";

function players(n: number): Candidate[] {
  // Volumes n..1 so the order is known: p001 is the top.
  return Array.from({ length: n }, (_, i) => ({
    key: `p${String(i + 1).padStart(3, "0")}`,
    volume: n - i,
  }));
}

describe("weeks", () => {
  it("starts on Monday 00:00Z", () => {
    expect(weekStartOf(new Date("2026-12-28T00:00:00Z"))).toBe("2026-12-28");
    expect(weekStartOf(new Date("2027-01-03T23:59:59Z"))).toBe("2026-12-28");
    expect(weekStartOf(new Date("2027-01-04T00:00:00Z"))).toBe("2027-01-04");
    expect(weekStartOf(new Date("2026-12-30T12:00:00Z"))).toBe("2026-12-28");
  });

  it("ends at the last millisecond of Sunday", () => {
    const { start, end } = weekBounds("2027-01-04");
    expect(start.toISOString()).toBe("2027-01-04T00:00:00.000Z");
    expect(end.toISOString()).toBe("2027-01-10T23:59:59.999Z");
    expect(addWeeks("2026-12-28", 1)).toBe("2027-01-04");
    expect(addWeeks("2027-01-04", -4)).toBe("2026-12-07");
  });

  it("treats weeks before 2026-12-21 as the team's dry run", () => {
    expect(isDryRunWeek("2026-12-14")).toBe(true);
    expect(isDryRunWeek("2026-12-21")).toBe(false);
  });

  it("keeps experienced players out of novice from the week of 2027-01-04", () => {
    expect(noviceFloorApplies("2026-12-21")).toBe(false);
    expect(noviceFloorApplies("2026-12-28")).toBe(false);
    expect(noviceFloorApplies("2027-01-04")).toBe(true);
  });
});

describe("levelsFor", () => {
  it("fills from the top", () => {
    expect(levelsFor(2)).toEqual(["diamond", "gold"]);
    expect(levelsFor(3)).toEqual(["diamond", "gold", "silver"]);
    expect(levelsFor(4)).toEqual(["diamond", "gold", "silver", "bronze"]);
    const many = levelsFor(44);
    expect(many.filter((l) => l === "diamond")).toHaveLength(1);
    expect(many.filter((l) => l === "gold")).toHaveLength(15);
    expect(many.filter((l) => l === "silver")).toHaveLength(14);
    expect(many.filter((l) => l === "bronze")).toHaveLength(14);
  });
});

describe("planGroups", () => {
  it("makes one single league under 40 players", () => {
    const g = planGroups(players(39), []);
    expect(g).toHaveLength(1);
    expect(g[0].level).toBe("single");
    expect(g[0].members).toHaveLength(39);
  });

  it("keeps every group between 20 and 40 for any size from 40 to 2000", () => {
    for (let n = 40; n <= 2000; n += 7) {
      const g = planGroups(players(n), []);
      for (const group of g) {
        expect(group.members.length).toBeGreaterThanOrEqual(GROUP_MIN);
        expect(group.members.length).toBeLessThanOrEqual(GROUP_MAX);
      }
      expect(g.reduce((a, x) => a + x.members.length, 0)).toBe(n);
    }
  });

  it("cuts from the top by volume", () => {
    const g = planGroups(players(90), []);
    expect(g.map((x) => x.level)).toEqual(["diamond", "gold", "silver"]);
    expect(g[0].members.map((m) => m.key)).toContain("p001");
    expect(g[0].members.map((m) => m.key)).not.toContain("p031");
    expect(g[2].members.map((m) => m.key)).toContain("p090");
    expect(evenSizes(90, 3)).toEqual([30, 30, 30]);
  });

  it("moves last week's podium at least one level up, into a group up to 40", () => {
    // p090 is at the very bottom (silver) by volume and finished on the
    // silver podium: next week it must sit in gold.
    const g = planGroups(players(90), [{ key: "p090", finishedLevel: "silver" }]);
    const gold = g.find((x) => x.level === "gold")!;
    const seat = gold.members.find((m) => m.key === "p090");
    expect(seat?.promotedFrom).toBe("silver");
    expect(g.find((x) => x.level === "silver")!.members.map((m) => m.key)).not.toContain("p090");
    expect(gold.members.length).toBeLessThanOrEqual(GROUP_MAX);
  });

  it("keeps a higher natural place for a podium player", () => {
    const g = planGroups(players(90), [{ key: "p001", finishedLevel: "silver" }]);
    const diamond = g.find((x) => x.level === "diamond")!;
    expect(diamond.members.find((m) => m.key === "p001")?.promotedFrom).toBeNull();
  });

  it("keeps a diamond podium in diamond even with low volume", () => {
    const g = planGroups(players(90), [{ key: "p089", finishedLevel: "diamond" }]);
    const diamond = g.find((x) => x.level === "diamond")!;
    expect(diamond.members.find((m) => m.key === "p089")?.promotedFrom).toBe("diamond");
  });

  it("puts last single league's podium in the top level", () => {
    const g = planGroups(players(120), [
      { key: "p118", finishedLevel: "single" },
      { key: "p119", finishedLevel: "single" },
      { key: "p120", finishedLevel: "single" },
    ]);
    const diamond = g.find((x) => x.level === "diamond")!;
    for (const k of ["p118", "p119", "p120"]) {
      expect(diamond.members.map((m) => m.key)).toContain(k);
    }
  });

  it("moves a novice podium up to bronze when bronze exists", () => {
    const g = planGroups(players(120), [{ key: "p120", finishedLevel: "novice" }]);
    expect(g.map((x) => x.level)).toEqual(["diamond", "gold", "silver", "bronze"]);
    // p120 is in bronze by volume already: no move.
    const bronze = g.find((x) => x.level === "bronze")!;
    expect(bronze.members.find((m) => m.key === "p120")?.promotedFrom).toBeNull();
  });

  it("overflows to the next group up when the target group is full", () => {
    // 150 players: 5 groups of 30 (diamond, gold x2, silver, bronze). Twelve
    // bronze podiums from several bronze-level groups last week go to silver:
    // silver holds 30 + up to 10, the rest go to the lowest gold.
    const promos = Array.from({ length: 12 }, (_, i) => ({
      key: `p${String(150 - i).padStart(3, "0")}`,
      finishedLevel: "bronze" as const,
    }));
    const g = planGroups(players(150), promos);
    for (const group of g) expect(group.members.length).toBeLessThanOrEqual(GROUP_MAX);
    const moved = g.flatMap((x) => x.members.filter((m) => m.promotedFrom === "bronze").map(() => x.level));
    expect(moved).toHaveLength(12);
    expect(moved.every((l) => l === "silver" || l === "gold" || l === "diamond")).toBe(true);
  });

  it("keeps a player who played less within one level of their best of the last 4 weeks", () => {
    // p090 sits in silver by volume but finished in diamond two weeks ago:
    // the floor is gold.
    const g = planGroups(players(90), [], new Map([["p090", floorFrom("diamond")!]]));
    const gold = g.find((x) => x.level === "gold")!;
    expect(gold.members.find((m) => m.key === "p090")).toMatchObject({ promotedFrom: null });
    expect(floorFrom("single")).toBeUndefined();
    expect(floorFrom("novice")).toBeUndefined();
    expect(floorFrom("gold")).toBe(2);
  });

  it("uses the higher of the podium move and the floor", () => {
    const g = planGroups(
      players(120),
      [{ key: "p120", finishedLevel: "bronze" }],
      new Map([["p120", floorFrom("diamond")!]]),
    );
    expect(g.find((x) => x.level === "gold")!.members.find((m) => m.key === "p120")?.promotedFrom).toBe("bronze");
  });

  it("never moves anyone down for a podium", () => {
    const g = planGroups(players(90), [{ key: "p001", finishedLevel: "gold" }]);
    expect(g[0].members.map((m) => m.key)).toContain("p001");
  });
});

describe("rankGroup and duel", () => {
  const at = (h: number) => new Date(Date.UTC(2027, 0, 5, h));
  const rows: ScoreRow[] = [
    { key: "a", score: 27, daysPlayed: 2, reachedAt: at(3), played: true },
    { key: "b", score: 23, daysPlayed: 3, reachedAt: at(1), played: true },
    { key: "c", score: 23, daysPlayed: 2, reachedAt: at(2), played: true },
    { key: "d", score: 0, daysPlayed: 1, reachedAt: null, played: true },
    { key: "e", score: 0, daysPlayed: 0, reachedAt: null, played: false },
  ];

  it("ranks by blocks, then days played, then who got there first; idle last", () => {
    const r = rankGroup(rows);
    expect(r.map((x) => [x.key, x.rank])).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
      ["d", 4],
      ["e", null],
    ]);
  });

  it("asks one more than the gap to pass, since a tie is not a pass", () => {
    const r = rankGroup(rows);
    expect(duel(r, "b")).toEqual({ kind: "gap", blocks: 5, place: 1 });
    expect(duel(r, "c")).toEqual({ kind: "gap", blocks: 1, place: 2 });
    expect(duel(r, "a")).toEqual({ kind: "lead", blocks: 4, overKey: "b" });
    expect(duel(r, "e")).toBeNull();
  });

  it("gives the podium only with blocks", () => {
    const r = rankGroup(rows);
    expect(isPodium(r[0])).toBe(true);
    expect(isPodium({ rank: 3, score: 0 })).toBe(false);
    expect(isPodium({ rank: 4, score: 9 })).toBe(false);
  });
});
