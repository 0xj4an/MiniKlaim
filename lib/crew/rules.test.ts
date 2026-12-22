import { describe, expect, it } from "vitest";
import {
  crewWeekOf,
  holdReasons,
  isPending,
  type MemberInput,
  memberView,
  rankOf,
  weekScore,
} from "@/lib/crew/rules";

const at = (s: string) => new Date(s);
const WEEK = "2027-01-04"; // a Monday
const NOW = at("2027-01-10T23:00:00Z");

function member(joined: string, runs: [string, number][]): MemberInput {
  return { playerId: "p", name: "x", joinedAt: at(joined), runs: runs.map(([e, b]) => ({ endedAt: at(e), blocks: b })) };
}

describe("crewWeekOf", () => {
  it("is the Monday 00:00Z of the week", () => {
    expect(crewWeekOf(at("2027-01-04T00:00:00Z"))).toBe(WEEK);
    expect(crewWeekOf(at("2027-01-10T23:59:59Z"))).toBe(WEEK);
    expect(crewWeekOf(at("2027-01-03T23:59:59Z"))).toBe("2026-12-28");
  });
});

describe("memberView", () => {
  it("counts on the 3rd different day with a clean run, within 14 days", () => {
    const m = member("2027-01-04T08:00:00Z", [
      ["2027-01-04T09:00:00Z", 3],
      ["2027-01-04T19:00:00Z", 3],
      ["2027-01-05T09:00:00Z", 1],
      ["2027-01-07T09:00:00Z", 2],
    ]);
    const v = memberView(m, WEEK, NOW);
    expect(v.memberDays).toBe(3);
    expect(v.countedAt).toEqual(at("2027-01-07T09:00:00Z"));
    expect(v.firstRunAt).toEqual(at("2027-01-04T09:00:00Z"));
  });

  it("does not count after the 14-day window, nor runs before joining or with 0 blocks", () => {
    const late = member("2027-01-01T00:00:00Z", [
      ["2027-01-02T09:00:00Z", 1],
      ["2027-01-03T09:00:00Z", 1],
      ["2027-01-16T09:00:00Z", 1],
    ]);
    expect(memberView(late, "2027-01-11", at("2027-01-20T00:00:00Z")).countedAt).toBeNull();
    const before = member("2027-01-05T00:00:00Z", [
      ["2027-01-04T09:00:00Z", 5],
      ["2027-01-05T09:00:00Z", 0],
      ["2027-01-06T09:00:00Z", 1],
    ]);
    const v = memberView(before, WEEK, NOW);
    expect(v.memberDays).toBe(1);
    expect(v.weekBlocks).toBe(1);
  });

  it("caps blocks at 500 per week, also in the lifetime sum", () => {
    const m = member("2026-12-28T00:00:00Z", [
      ["2026-12-29T09:00:00Z", 400],
      ["2026-12-30T09:00:00Z", 400],
      ["2027-01-05T09:00:00Z", 120],
    ]);
    const v = memberView(m, "2026-12-28", NOW);
    expect(v.weekBlocks).toBe(500);
    expect(v.lifetimeBlocks).toBe(620);
  });
});

describe("weekScore", () => {
  it("adds first run, counted, big days and a point per 10 blocks", () => {
    const m = member("2027-01-04T08:00:00Z", [
      ["2027-01-04T09:00:00Z", 12], // first run, big day
      ["2027-01-05T09:00:00Z", 4],
      ["2027-01-06T09:00:00Z", 5], // counted
    ]);
    // 10 first run + 50 counted + 10 big day + floor(21 / 10)
    expect(weekScore([m], WEEK, NOW)).toBe(10 + 50 + 10 + 2);
  });

  it("gives nothing for a week the member did nothing in", () => {
    const m = member("2026-12-28T08:00:00Z", [["2026-12-28T09:00:00Z", 50]]);
    expect(weekScore([m], WEEK, NOW)).toBe(0);
  });
});

describe("isPending", () => {
  it("is a member inside the 14 days and not counted", () => {
    const v = memberView(member("2027-01-04T08:00:00Z", []), WEEK, NOW);
    expect(isPending(v, NOW)).toBe(true);
    expect(isPending(v, at("2027-01-19T08:00:01Z"))).toBe(false);
  });
});

describe("holdReasons", () => {
  const click = at("2027-01-04T07:00:00Z");
  it("holds a crew with 10 joins in one week", () => {
    const nine = Array.from({ length: 9 }, () => ({ joinedAt: at("2027-01-05T00:00:00Z"), clickedAt: click }));
    expect(holdReasons(nine)).toEqual([]);
    expect(holdReasons([...nine, { joinedAt: at("2027-01-06T00:00:00Z"), clickedAt: click }])).toEqual([
      "many-joins",
    ]);
  });

  it("holds a join with no click or before the click", () => {
    expect(holdReasons([{ joinedAt: at("2027-01-05T00:00:00Z"), clickedAt: null }])).toEqual(["no-click"]);
    expect(holdReasons([{ joinedAt: at("2027-01-04T06:00:00Z"), clickedAt: click }])).toEqual(["no-click"]);
  });
});

describe("holdReasons same-device", () => {
  const click = at("2027-01-04T07:00:00Z");
  const m = (keys: string[]) => ({ joinedAt: at("2027-01-05T00:00:00Z"), clickedAt: click, deviceKeys: keys });
  it("holds a member on the recruiter's phone or another member's", () => {
    expect(holdReasons([m(["a"]), m(["b"])], ["r"])).toEqual([]);
    expect(holdReasons([m(["r"])], ["r"])).toEqual(["same-device"]);
    expect(holdReasons([m(["a"]), m(["b", "a"])], ["r"])).toEqual(["same-device"]);
  });
});

describe("rankOf", () => {
  it("ranks by score, ties share, 0 has no rank", () => {
    expect(rankOf(30, [50, 30, 30, 10])).toBe(2);
    expect(rankOf(0, [50])).toBeNull();
  });
});
