import { describe, expect, it } from "vitest";
import {
  showHomeInvite,
  CREW_PUBLIC_FROM,
  type CrewMember,
  crewCardView,
  crewInviteUrl,
  crewsPublic,
  parseCrewBoard,
  parseCrewResponse,
  sortMembers,
  withCountRule,
} from "./view";

const member = (over: Partial<CrewMember>): CrewMember => ({
  name: "ana",
  joinedAt: "2026-12-23T14:02:11.000Z",
  counted: false,
  countedAt: null,
  memberDays: 0,
  weekBlocks: 0,
  lifetimeBlocks: 0,
  ...over,
});

const crew = {
  week: "2026-12-28",
  score: 140,
  rank: 3,
  crews: 41,
  invited: 2,
  counted: 1,
  pending: 1,
  underReview: false,
  members: [member({}), member({ name: "beto", counted: true })],
};

describe("crewCardView", () => {
  it("hides on no answer (404 gate, 403, failure)", () => {
    expect(crewCardView(null)).toEqual({ kind: "hidden" });
  });
  it("asks to invite when the player has no crew and joined none", () => {
    expect(crewCardView({ crew: null, memberOf: null })).toEqual({ kind: "empty" });
  });
  it("shows the recruit line alone", () => {
    const memberOf = { recruiter: "pedro9", counted: false, memberDays: 1 };
    expect(crewCardView({ crew: null, memberOf })).toEqual({ kind: "member", memberOf });
  });
  it("shows the crew, keeping the recruit line too", () => {
    const memberOf = { recruiter: "pedro9", counted: true, memberDays: 3 };
    const v = crewCardView({ crew, memberOf });
    expect(v.kind).toBe("crew");
    expect(v.kind === "crew" && v.memberOf).toEqual(memberOf);
  });
});

describe("sortMembers", () => {
  it("puts counted first, then week blocks, then newest", () => {
    const sorted = sortMembers([
      member({ name: "a", weekBlocks: 50 }),
      member({ name: "b", counted: true, weekBlocks: 1 }),
      member({ name: "c", weekBlocks: 50, joinedAt: "2026-12-24T00:00:00.000Z" }),
      member({ name: "d", weekBlocks: 90 }),
    ]);
    expect(sorted.map((m) => m.name)).toEqual(["b", "d", "c", "a"]);
  });
  it("does not change the input", () => {
    const input = [member({ name: "a" }), member({ name: "b", counted: true })];
    sortMembers(input);
    expect(input.map((m) => m.name)).toEqual(["a", "b"]);
  });
});

describe("crewInviteUrl", () => {
  it("points at the crew page with the ref, lower case", () => {
    expect(crewInviteUrl("https://miniklaim.fun", "Pedro9")).toBe(
      "https://miniklaim.fun/c/pedro9?ref=pedro9",
    );
  });
});

describe("parseCrewResponse", () => {
  it("accepts the contract shape", () => {
    expect(parseCrewResponse({ crew, memberOf: null })).toEqual({ crew, memberOf: null });
  });
  it("keeps a recruiter with no name (QA, #601)", () => {
    const memberOf = { recruiter: null, counted: false, memberDays: 0 };
    expect(parseCrewResponse({ crew, memberOf })).toEqual({ crew, memberOf });
  });
  it("refuses odd bodies", () => {
    expect(parseCrewResponse(null)).toBeNull();
    expect(parseCrewResponse({ error: "not-found" })).toBeNull();
    expect(parseCrewResponse({ crew: { members: "x" }, memberOf: null })).toBeNull();
    expect(parseCrewResponse({ crew: null, memberOf: { recruiter: 1 } })).toBeNull();
  });
});

describe("parseCrewBoard", () => {
  it("keeps well formed rows", () => {
    const board = parseCrewBoard({
      week: "2026-12-21",
      crews: [{ rank: 1, name: "pedro9", size: 4, score: 310 }, { rank: 2 }],
    });
    expect(board).toEqual({
      week: "2026-12-21",
      crews: [{ rank: 1, name: "pedro9", size: 4, score: 310 }],
    });
  });
  it("reads an unreviewed board as empty", () => {
    expect(parseCrewBoard({ week: null, crews: [] })).toEqual({ week: null, crews: [] });
    expect(parseCrewBoard("x")).toEqual({ week: null, crews: [] });
  });
});

describe("crewsPublic", () => {
  it("opens on the launch date", () => {
    expect(crewsPublic(CREW_PUBLIC_FROM - 1)).toBe(false);
    expect(crewsPublic(CREW_PUBLIC_FROM)).toBe(true);
  });
});

describe("withCountRule", () => {
  it("fills the rule numbers", () => {
    expect(withCountRule("after {days} days in {weeks} weeks")).toBe("after 3 days in 2 weeks");
  });
});

describe("showHomeInvite", () => {
  const ran = "2026-12-25T10:00:00.000Z";
  it("hides Invite until the first run", () => {
    expect(showHomeInvite({ lastRunAt: null, hasActiveRun: false, totalRuns: 0 })).toBe(false);
    expect(showHomeInvite({ lastRunAt: undefined, hasActiveRun: false, totalRuns: null })).toBe(false);
  });
  it("shows it once a run is done", () => {
    expect(showHomeInvite({ lastRunAt: ran, hasActiveRun: false, totalRuns: null })).toBe(true);
    expect(showHomeInvite({ lastRunAt: ran, hasActiveRun: false, totalRuns: 1 })).toBe(true);
  });
  it("waits while the only run is still going", () => {
    expect(showHomeInvite({ lastRunAt: ran, hasActiveRun: true, totalRuns: 1 })).toBe(false);
    expect(showHomeInvite({ lastRunAt: ran, hasActiveRun: true, totalRuns: null })).toBe(false);
    expect(showHomeInvite({ lastRunAt: ran, hasActiveRun: true, totalRuns: 2 })).toBe(true);
  });
});
