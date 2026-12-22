import { describe, expect, it } from "vitest";
import {
  duelShare,
  leagueVisible,
  levelAbove,
  podiumBadge,
  rivalBlocks,
  rowsAround,
  weekRange,
  type LeagueGroup,
  type LeagueRow,
} from "./view";

const row = (rank: number | null, name: string, you = false): LeagueRow => ({
  rank,
  name,
  blocks: rank === null ? null : 100 - rank,
  you,
  podium: rank !== null && rank <= 3,
});

describe("league view helpers", () => {
  it("moves a podium up one level, never past diamond or in a single league", () => {
    expect(levelAbove("novice")).toBe("bronze");
    expect(levelAbove("silver")).toBe("gold");
    expect(levelAbove("gold")).toBe("diamond");
    expect(levelAbove("diamond")).toBeNull();
    expect(levelAbove("single")).toBeNull();
  });

  it("shows the places around the player on the home card", () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((r) => row(r, `p${r}`, r === 5));
    expect(rowsAround(rows).map((r) => r.rank)).toEqual([4, 5, 6]);
    const first = [1, 2, 3, 4].map((r) => row(r, `p${r}`, r === 1));
    expect(rowsAround(first).map((r) => r.rank)).toEqual([1, 2, 3]);
    const last = [1, 2, 3, 4].map((r) => row(r, `p${r}`, r === 4));
    expect(rowsAround(last).map((r) => r.rank)).toEqual([2, 3, 4]);
  });

  it("shows the top two and the player's own dash row before their first run", () => {
    const rows = [row(1, "a"), row(2, "b"), row(3, "c"), row(null, "me", true)];
    expect(rowsAround(rows).map((r) => r.name)).toEqual(["a", "b", "me"]);
  });

  it("works out the rival's blocks from the duel (a tie is not a pass)", () => {
    expect(rivalBlocks(23, { kind: "gap", blocks: 5, place: 4, name: "x" })).toBe(27);
    expect(rivalBlocks(61, { kind: "lead", blocks: 17, name: "x" })).toBe(44);
  });

  it("keeps both sides of the duel bar visible", () => {
    expect(duelShare(23, 27)).toBeCloseTo(0.46, 2);
    expect(duelShare(0, 0)).toBe(0.5);
    expect(duelShare(0, 10)).toBe(0.05);
  });

  it("keeps a dry-run week for the team", () => {
    const g = { week: { dryRun: true } } as LeagueGroup;
    expect(leagueVisible(g, false)).toBe(false);
    expect(leagueVisible(g, true)).toBe(true);
    expect(leagueVisible({ week: { dryRun: false } } as LeagueGroup, false)).toBe(true);
  });

  it("names the week in the player's language", () => {
    expect(weekRange("2026-12-14", "es")).toBe("14 al 20 de diciembre");
    expect(weekRange("2026-12-14", "en")).toBe("Dec 14 to 20");
    expect(weekRange("2026-12-28", "es")).toBe("28 de diciembre al 3 de enero");
  });

  it("never promises the badge before the review or for a held podium", () => {
    expect(podiumBadge({ podium: true, reviewed: true, badgeHeld: false })).toBe("counts");
    expect(podiumBadge({ podium: true, reviewed: false, badgeHeld: false })).toBe("review");
    expect(podiumBadge({ podium: true, reviewed: true, badgeHeld: true })).toBe("none");
    expect(podiumBadge({ podium: false, reviewed: true, badgeHeld: false })).toBe("none");
  });
});
