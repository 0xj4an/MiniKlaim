import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/league/read", () => ({ leagueBuildingNow: vi.fn() }));

const { leagueBuildingHint } = await import("@/lib/league/homeHint");

afterEach(() => vi.useRealTimers());

describe("leagueBuildingHint", () => {
  it("passes the answer through when it comes in time", async () => {
    expect(await leagueBuildingHint(async () => true)).toBe(true);
    expect(await leagueBuildingHint(async () => false)).toBe(false);
  });

  it("answers false when the read fails", async () => {
    expect(
      await leagueBuildingHint(() => Promise.reject(new Error("db down"))),
    ).toBe(false);
  });

  it("answers false once the deadline passes, without waiting for the read", async () => {
    vi.useFakeTimers();
    const slow = () => new Promise<boolean>(() => {});
    const answer = leagueBuildingHint(slow, 300);
    await vi.advanceTimersByTimeAsync(300);
    expect(await answer).toBe(false);
  });
});
