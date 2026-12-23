import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ player: string; linked?: string[] }> = [];
let release: () => void = () => {};

vi.mock("@/lib/onchain/badgeEligibility", () => ({
  computeBadgeStats: async (player: string, linked?: string[]) => {
    calls.push({ player, linked });
    await new Promise<void>((r) => (release = r));
    return { totalRuns: calls.length };
  },
}));

const { displayBadgeStats, clearDisplayBadgeStats } = await import("./displayBadgeStats");

const A = "0xAbC0000000000000000000000000000000000001";

describe("displayBadgeStats", () => {
  beforeEach(() => {
    calls.length = 0;
    clearDisplayBadgeStats();
  });

  it("runs one build for callers that arrive together, whatever the case", async () => {
    const one = displayBadgeStats(A, ["0xabc0000000000000000000000000000000000001"]);
    const two = displayBadgeStats(A.toLowerCase() as `0x${string}`);
    await Promise.resolve();
    release();
    expect(await one).toEqual(await two);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      player: A.toLowerCase(),
      linked: ["0xabc0000000000000000000000000000000000001"],
    });
  });

  it("serves the kept copy without a new build", async () => {
    const first = displayBadgeStats(A);
    await Promise.resolve();
    release();
    await first;
    await displayBadgeStats(A);
    expect(calls).toHaveLength(1);
  });
});
