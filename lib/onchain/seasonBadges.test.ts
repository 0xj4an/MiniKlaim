import { describe, expect, it } from "vitest";
import { seasonStatsFor } from "@/lib/onchain/seasonBadges";
import { SEASON_CLOSES_AT, SEASON_PUBLIC_FROM, seasonVisible } from "@/lib/season/publicGate";
import { badgeGroups } from "@/lib/onchain/badgeCatalog";
import { eligibleFromStats, type BadgeStats } from "@/lib/onchain/badgeRules";

const W = "0x00000000000000000000000000000000000000a1";

describe("season badges (B105)", () => {
  it("count nothing before the season closes", async () => {
    expect(await seasonStatsFor([W], new Date("2027-01-31T23:59:59Z"))).toEqual({ seasonTop10: 0, cityDuelWins: 0 });
    expect(SEASON_CLOSES_AT.toISOString()).toBe("2027-02-01T00:00:00.000Z");
  });

  it("the group stays hidden until 2027-01-01", () => {
    const ids = (d: string) => badgeGroups(new Date(d)).flatMap((g) => g.ids);
    expect(ids("2026-12-31T23:59:59Z")).not.toContain(103);
    expect(ids("2026-12-31T23:59:59Z")).not.toContain(104);
    expect(ids("2027-01-01T00:00:00Z")).toEqual(expect.arrayContaining([103, 104]));
    expect(SEASON_PUBLIC_FROM.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("only preview wallets see the season early", () => {
    const early = new Date("2026-12-30T00:00:00Z");
    expect(seasonVisible(W, early, "")).toBe(false);
    expect(seasonVisible(W, early, W.toUpperCase().replace("0X", "0x"))).toBe(true);
    expect(seasonVisible(null, early, W)).toBe(false);
    expect(seasonVisible(null, SEASON_PUBLIC_FROM, "")).toBe(true);
  });

  it("103 needs a top-10 finish, 104 a duel win", () => {
    const zero = Object.fromEntries(
      Object.keys(eligibleFromStatsKeys()).map((k) => [k, 0]),
    ) as BadgeStats;
    const at = (s: Partial<BadgeStats>) => eligibleFromStats({ ...zero, ...s }).map(Number);
    expect(at({})).not.toContain(103);
    expect(at({ seasonTop10: 1 })).toContain(103);
    expect(at({ seasonTop10: 1 })).not.toContain(104);
    expect(at({ cityDuelWins: 1 })).toEqual([104]);
  });
});

// Every BadgeStats key, so the zero fixture cannot miss one.
function eligibleFromStatsKeys(): Record<keyof BadgeStats, true> {
  return {
    totalRuns: true, hexesOwned: true, bestRunHexes: true, bestRunDistance: true,
    lifetimeDistance: true, cityCount: true, conquests: true, fairConquests: true,
    countryCount: true, streak: true, bestWeekBigRunDays: true, bestCheckedRunHexes: true,
    bestCheckedRunDistance: true, leaguePodiums: true, freeWeeksCompleted: true,
    countedRecruits: true, crewBlocks: true, crewMember: true, seasonTop10: true,
    cityDuelWins: true,
  };
}
