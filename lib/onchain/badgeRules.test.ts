import { describe, expect, it } from "vitest";
import { BADGE_IDS } from "@/lib/onchain/badges";
import { BADGE_META, BADGE_META_ES, badgeSvg } from "@/lib/onchain/badgeArt";
import { BADGE_GROUPS, badgeGroups, evaluateBadges } from "@/lib/onchain/badgeCatalog";
import {
  badgeProgress,
  BADGE_RULES,
  bestWeekDays,
  eligibleFromStats,
  type BadgeStats,
} from "@/lib/onchain/badgeRules";

const zero: BadgeStats = {
  totalRuns: 0,
  hexesOwned: 0,
  bestRunHexes: 0,
  bestRunDistance: 0,
  lifetimeDistance: 0,
  cityCount: 0,
  conquests: 0,
  fairConquests: 0,
  leaguePodiums: 0,
  freeWeeksCompleted: 0,
  countedRecruits: 0,
  crewBlocks: 0,
  crewMember: 0,
  seasonTop10: 0,
  cityDuelWins: 0,
  countryCount: 0,
  streak: 0,
  bestWeekBigRunDays: 0,
  bestCheckedRunHexes: 0,
  bestCheckedRunDistance: 0,
};

describe("badge rules", () => {
  it("covers each badge once", () => {
    const names = BADGE_RULES.map(([b]) => b);
    expect(new Set(names).size).toBe(names.length);
  });

  it("gives nothing for no activity", () => {
    expect(eligibleFromStats(zero)).toEqual([]);
  });

  it("qualifies at the threshold, not below", () => {
    expect(eligibleFromStats({ ...zero, hexesOwned: 4 })).toEqual([BADGE_IDS.firstBlock]);
    expect(eligibleFromStats({ ...zero, hexesOwned: 5 })).toEqual([BADGE_IDS.firstBlock, BADGE_IDS.fiveBlocks]);
    expect(eligibleFromStats({ ...zero, streak: 3 })).toContain(BADGE_IDS.threeDays);
  });

  it("reports progress toward the challenge badges, capped at the target", () => {
    const ids = [2, 16, 26, 43];
    const p = badgeProgress({ ...zero, hexesOwned: 22, bestRunHexes: 3, streak: 1, conquests: 0 }, ids);
    expect(p.map((x) => [x.id, x.have, x.need])).toEqual([
      [2, 5, 5],
      [16, 3, 5],
      [26, 1, 3],
      [43, 0, 1],
    ]);
  });

  it("skips badges with no stat rule", () => {
    expect(badgeProgress(zero, [9999])).toEqual([]);
  });
});

describe("catalog from 64 on (B048, B051, B054)", () => {
  const ids = Object.values(BADGE_IDS).map(Number);

  it("gives every badge a rule, both names, art and a display group", () => {
    const frame = badgeSvg(9999).length + 5;
    const ruled = new Set(BADGE_RULES.map(([b]) => Number(BADGE_IDS[b])));
    const grouped = BADGE_GROUPS.flatMap((g) => g.ids);
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const id of ids) {
      expect(ruled.has(id), `rule ${id}`).toBe(true);
      expect(BADGE_META[id]?.name, `en ${id}`).toBeTruthy();
      expect(BADGE_META_ES[id]?.name, `es ${id}`).toBeTruthy();
      expect(grouped, `group ${id}`).toContain(id);
      // An id with no glyph renders the bare frame; every badge adds to it.
      expect(badgeSvg(id).length, `art ${id}`).toBeGreaterThan(frame);
    }
    expect(grouped.sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
  });

  it("ships every catalog id", () => {
    // 56-63 are in the catalog; nobody qualifies until T&S reviews a crew week.
    for (const live of [56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 68, 79, 80, 100, 101, 102, 95, 96, 97, 98, 99]) {
      expect(ids).toContain(live);
    }
  });

  it("weekly challenge badges unlock at 1, 4, 12, 26 and 52 weeks", () => {
    const at = (s: Partial<BadgeStats>) => eligibleFromStats({ ...zero, ...s }).map(Number);
    expect(at({ freeWeeksCompleted: 0 })).not.toContain(95);
    expect(at({ freeWeeksCompleted: 1 })).toContain(95);
    expect(at({ freeWeeksCompleted: 3 })).not.toContain(96);
    expect(at({ freeWeeksCompleted: 4 })).toEqual(expect.arrayContaining([95, 96]));
    expect(at({ freeWeeksCompleted: 51 })).not.toContain(99);
    expect(at({ freeWeeksCompleted: 52 })).toEqual(expect.arrayContaining([95, 96, 97, 98, 99]));
  });

  it("crew badges read recruits, crew blocks and membership", () => {
    const at = (s: Partial<BadgeStats>) => eligibleFromStats({ ...zero, ...s }).map(Number);
    expect(at({ countedRecruits: 1 })).toContain(56);
    expect(at({ countedRecruits: 24 })).not.toContain(59);
    expect(at({ countedRecruits: 25 })).toEqual(expect.arrayContaining([56, 57, 58, 59]));
    expect(at({ crewBlocks: 499 })).not.toContain(60);
    expect(at({ crewBlocks: 10_000 })).toEqual(expect.arrayContaining([60, 61, 62]));
    expect(at({ crewMember: 0 })).not.toContain(63);
    expect(at({ crewMember: 1 })).toContain(63);
  });

  it("league podium badges unlock at 1, 5 and 20 podiums", () => {
    const at = (s: Partial<BadgeStats>) => eligibleFromStats({ ...zero, ...s }).map(Number);
    expect(at({ leaguePodiums: 0 })).not.toContain(100);
    expect(at({ leaguePodiums: 1 })).toContain(100);
    expect(at({ leaguePodiums: 4 })).not.toContain(101);
    expect(at({ leaguePodiums: 5 })).toEqual(expect.arrayContaining([100, 101]));
    expect(at({ leaguePodiums: 19 })).not.toContain(102);
    expect(at({ leaguePodiums: 20 })).toEqual(expect.arrayContaining([100, 101, 102]));
  });

  it("renames 11 and 17", () => {
    expect(BADGE_META[11].name).toBe("Steady");
    expect(BADGE_META_ES[11].name).toBe("Constante");
    expect(BADGE_META[17].name).toBe("10K");
    expect(BADGE_META_ES[17].name).toBe("10K");
    expect(BADGE_META[20].description).toBe("Cover 50 km in total");
    expect(BADGE_META_ES[20].description).toBe("Recorre 50 km en total");
    expect(BADGE_META[7].description).toBe("Own 1,000 blocks");
  });

  it("hits each new threshold exactly", () => {
    const at = (s: Partial<BadgeStats>) => eligibleFromStats({ ...zero, ...s }).map(Number);
    expect(at({ totalRuns: 9 })).not.toContain(64);
    expect(at({ totalRuns: 10 })).toContain(64);
    expect(at({ totalRuns: 25 })).toContain(65);
    expect(at({ bestWeekBigRunDays: 3 })).not.toContain(66);
    expect(at({ bestWeekBigRunDays: 4 })).toContain(66);
    expect(at({ hexesOwned: 50 })).toContain(84);
    expect(at({ hexesOwned: 24_999 })).not.toContain(67);
    expect(at({ hexesOwned: 25_000 })).toContain(67);
    expect(at({ hexesOwned: 1_000_000 })).toEqual(expect.arrayContaining([69, 70, 71, 72, 73]));
    expect(at({ conquests: 10 })).toContain(85);
    // The conquest top tiers read fair conquests (B055), never the raw count.
    for (const id of [68, 79, 80]) expect(at({ conquests: 1_000_000 })).not.toContain(id);
    expect(at({ conquests: 1_000_000 })).toEqual(expect.arrayContaining([43, 85, 44, 45, 46, 47]));
    expect(at({ fairConquests: 2_499 })).not.toContain(68);
    expect(at({ fairConquests: 2_500 })).toContain(68);
    expect(at({ fairConquests: 5_000 })).toEqual(expect.arrayContaining([68, 79]));
    expect(at({ fairConquests: 9_999 })).not.toContain(80);
    expect(at({ fairConquests: 10_000 })).toEqual(expect.arrayContaining([68, 79, 80]));
    expect(at({ bestRunHexes: 500 })).toEqual(expect.arrayContaining([16, 81, 82, 91, 83]));
    expect(at({ bestRunHexes: 499 })).not.toContain(83);
    // The vehicle range reads checked runs only (B024), never the raw best run.
    expect(at({ bestRunHexes: 1_000_000, bestRunDistance: 5_000_000 })).not.toEqual(
      expect.arrayContaining([74]),
    );
    for (const id of [74, 75, 76, 77, 89, 90, 92, 93]) {
      expect(at({ bestRunHexes: 1_000_000, bestRunDistance: 5_000_000 })).not.toContain(id);
    }
    expect(at({ bestCheckedRunHexes: 999 })).not.toContain(89);
    expect(at({ bestCheckedRunHexes: 1_000 })).toContain(89);
    expect(at({ bestCheckedRunHexes: 2_500 })).toEqual(expect.arrayContaining([89, 90]));
    expect(at({ bestCheckedRunHexes: 9_999 })).not.toContain(93);
    expect(at({ bestCheckedRunHexes: 10_000 })).toEqual(expect.arrayContaining([89, 90, 92, 93]));
    expect(at({ bestCheckedRunDistance: 99_999 })).not.toContain(74);
    expect(at({ bestCheckedRunDistance: 100_000 })).toContain(74);
    expect(at({ bestCheckedRunDistance: 250_000 })).toContain(75);
    expect(at({ bestCheckedRunDistance: 500_000 })).toContain(76);
    expect(at({ bestCheckedRunDistance: 999_999 })).not.toContain(77);
    expect(at({ bestCheckedRunDistance: 1_000_000 })).toEqual(expect.arrayContaining([74, 75, 76, 77]));
    expect(at({ bestRunDistance: 2_000 })).toContain(94);
    expect(at({ bestRunDistance: 4_999 })).not.toContain(87);
    expect(at({ bestRunDistance: 5_000 })).toContain(87);
    expect(at({ lifetimeDistance: 10_000 })).toContain(88);
    expect(at({ lifetimeDistance: 250_000 })).toContain(78);
    expect(at({ cityCount: 5 })).toContain(86);
  });

  it("profile and claim agree on every badge", () => {
    const s = {
      hexesOwned: 30_000,
      totalRuns: 30,
      bestRunHexes: 300,
      bestRunDistanceMeters: 6_000,
      streak: 2,
      bestStreak: 8,
      lifetimeDistanceMeters: 300_000,
      cityCount: 6,
      conquests: 12,
      countryCount: 2,
      bestWeekBigRunDays: 4,
      bestCheckedRunHexes: 2_600,
      bestCheckedRunDistanceMeters: 260_000,
      fairConquests: 2_600,
      leaguePodiums: 5,
      freeWeeksCompleted: 4,
      countedRecruits: 0,
      crewBlocks: 0,
      crewMember: 0,
    };
    // After the leagues and the free track open, so 95-102 are listed (badgeGroups).
    const fromCatalog = evaluateBadges(s, "en", new Date("2027-01-11T00:00:00Z"))
      .filter((b) => b.unlocked)
      .map((b) => b.onchainId)
      .sort((a, b) => a - b);
    const fromRules = eligibleFromStats({
      totalRuns: 30,
      hexesOwned: 30_000,
      bestRunHexes: 300,
      bestRunDistance: 6_000,
      lifetimeDistance: 300_000,
      cityCount: 6,
      conquests: 12,
      countryCount: 2,
      streak: 8,
      bestWeekBigRunDays: 4,
      bestCheckedRunHexes: 2_600,
      bestCheckedRunDistance: 260_000,
      fairConquests: 2_600,
      leaguePodiums: 5,
      freeWeeksCompleted: 4,
      countedRecruits: 0,
      crewBlocks: 0,
      crewMember: 0,
      seasonTop10: 0,
      cityDuelWins: 0,
    })
      .map(Number)
      .sort((a, b) => a - b);
    expect(fromCatalog).toEqual(fromRules);
  });
});

describe("bestWeekDays (Regular, 66)", () => {
  it("counts distinct days inside one Monday-to-Sunday week", () => {
    // 2026-12-21 is a Monday, 2026-12-27 the Sunday of that week.
    expect(bestWeekDays(["2026-12-21", "2026-12-23", "2026-12-25", "2026-12-27"])).toBe(4);
  });

  it("does not join days across a Sunday-to-Monday boundary", () => {
    // Fri, Sat, Sun of one week and Mon of the next: 3 and 1.
    expect(bestWeekDays(["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"])).toBe(3);
  });

  it("ignores duplicates and bad input", () => {
    expect(bestWeekDays(["2026-12-22", "2026-12-22", "nope"])).toBe(1);
    expect(bestWeekDays([])).toBe(0);
  });
});

describe("league badge group", () => {
  it("stays hidden until the leagues open", () => {
    const ids = (d: string) => badgeGroups(new Date(d)).flatMap((g) => g.ids);
    expect(ids("2026-12-20T23:59:59Z")).not.toContain(100);
    expect(ids("2026-12-21T00:00:00Z")).toEqual(expect.arrayContaining([100, 101, 102]));
    expect(ids("2026-12-20T23:59:59Z")).not.toContain(95);
    expect(ids("2026-12-21T00:00:00Z")).toEqual(expect.arrayContaining([95, 96, 97, 98, 99]));
    // Crew badges are open (crewBadgeGate): the groups show once crews are public.
    expect(ids("2030-01-01T00:00:00Z")).toEqual(expect.arrayContaining([56, 57, 58, 59, 60, 61, 62, 63]));
  });
});
