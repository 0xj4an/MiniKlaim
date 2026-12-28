import { beforeEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn();
vi.mock("@/lib/db", () => ({ db: { execute: (...a: unknown[]) => execute(...a) } }));

/**
 * A production build loads these modules once per server chunk: the boot
 * warm runs in instrumentation's copy and the leaderboard route in its own.
 * vi.resetModules gives a second copy the same way. The first call from the
 * second copy must find what the first built (28 Dec 2026: it built again,
 * 8.85 s after the 887 deploy).
 */
describe("leaderboard caches across copies of the module", () => {
  beforeEach(async () => {
    vi.resetModules();
    execute.mockReset();
    execute.mockResolvedValue([]);
    const ranking = await import("./leaderboardRanking");
    const page = await import("./leaderboardPage");
    ranking.clearRankingCache();
    page.clearLeaderboardPageCache();
  });

  it("builds the ranking once for every copy", async () => {
    const first = await import("./leaderboardRanking");
    await first.getRanking();
    const calls = execute.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    vi.resetModules();
    const second = await import("./leaderboardRanking");
    expect(second).not.toBe(first);
    await second.getRanking();
    expect(execute.mock.calls.length).toBe(calls);
  });

  it("builds the top page once for every copy", async () => {
    execute.mockImplementation((q: unknown) => {
      void q;
      return Promise.resolve(
        execute.mock.calls.length === 1
          ? [{ groupKey: "0xa", rank: 1, address: "0xa", username: null, hexCount: 9 }]
          : [],
      );
    });
    const first = await import("./leaderboardPage");
    const top = await first.getLeaderboardTop();
    expect(top).toHaveLength(1);
    const calls = execute.mock.calls.length;
    vi.resetModules();
    const second = await import("./leaderboardPage");
    expect(second).not.toBe(first);
    expect(await second.getLeaderboardTop()).toEqual(top);
    expect(execute.mock.calls.length).toBe(calls);
  });
});
