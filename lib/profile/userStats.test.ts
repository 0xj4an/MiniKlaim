import { beforeEach, describe, expect, it, vi } from "vitest";

// The cache only: the build is checked against a database in userStats.db.test.ts.
let builds = 0;
vi.mock("@/lib/players", () => ({
  addressesForPlayer: vi.fn(async (a: string) => {
    builds++;
    return [a];
  }),
}));
vi.mock("@/lib/stats/limit", () => ({
  STATS_PARALLEL: 4,
  inBatches: vi.fn(async () => [[], { totalRuns: builds, bestRunHexes: 0, bestRunDistance: 0, lifetimeDistance: 0 },
    { days: [], timeZone: "UTC" }, 0, [], 0, { hexes: 0, distance: 0 }, 0, 0,
    { countedRecruits: 0, crewBlocks: 0, crewMember: 0 }, null]),
}));
vi.mock("@/lib/rankSnapshot", () => ({ rankFromSnapshot: async () => 1 }));
vi.mock("@/lib/leaderboardRanking", () => ({ getRanking: vi.fn(), rankForCount: () => null }));
vi.mock("@/lib/db", () => ({ db: {} }));

const { userStats, clearUserStats, forgetUserStats } = await import("./userStats");
const A = "0xAbC0000000000000000000000000000000000001";

describe("userStats cache (B090b)", () => {
  beforeEach(() => {
    builds = 0;
    clearUserStats();
  });

  it("builds once for callers together and within the minute, whatever the case", async () => {
    const [one, two] = await Promise.all([userStats(A), userStats(A.toLowerCase())]);
    expect(one).toBe(two);
    await userStats(A);
    expect(builds).toBe(1);
    expect(one.totalRuns).toBe(1);
  });

  it("builds again after a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await userStats(A);
      vi.setSystemTime(Date.now() + 60_000);
      await userStats(A);
      expect(builds).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("after the minute, answers the old copy at once and builds a new one behind it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const first = await userStats(A);
      vi.setSystemTime(Date.now() + 61_000);
      const second = await userStats(A);
      expect(second).toBe(first);
      expect(builds).toBe(2);
      await Promise.resolve();
      await new Promise((r) => setImmediate(r));
      const third = await userStats(A);
      expect(third.totalRuns).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for a new build once the copy is over 30 minutes old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await userStats(A);
      vi.setSystemTime(Date.now() + 30 * 60_000);
      const late = await userStats(A);
      expect(late.totalRuns).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("builds again right after forgetUserStats, for that wallet only", async () => {
    const other = "0x00000000000000000000000000000000000000b2";
    await userStats(A);
    await userStats(other);
    forgetUserStats(A);
    await userStats(A);
    await userStats(other);
    expect(builds).toBe(3);
  });
});
