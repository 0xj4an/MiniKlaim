import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lifetimeCalls: Array<{ player: string; wallets: string[] }> = [];
const ownedCalls: string[][] = [];
let held = false;
let release: () => void = () => {};
let hexesOwned = 5;

vi.mock("@/lib/onchain/badgeEligibility", () => ({
  lifetimeBadgeStats: async (player: string, wallets: string[]) => {
    lifetimeCalls.push({ player, wallets });
    if (held) await new Promise<void>((r) => (release = r));
    return { totalRuns: lifetimeCalls.length };
  },
  ownedBlockStats: async (wallets: string[]) => {
    ownedCalls.push(wallets);
    return { hexesOwned, cityCount: 1, countryCount: 1 };
  },
}));
vi.mock("@/lib/players", () => ({
  addressesForPlayer: async (w: string) => [w.toLowerCase()],
}));

const {
  displayBadgeStats,
  displayStaleUsable,
  clearDisplayBadgeStats,
  forgetDisplayBadgeStats,
} = await import("./displayBadgeStats");

const A = "0xAbC0000000000000000000000000000000000001";
const a = A.toLowerCase();
const MIN = 60_000;
const W51 = { challengeId: "w51", closesAt: new Date("2026-12-27T23:59:59Z") };
const W52 = { challengeId: "w52", closesAt: new Date("2027-01-03T23:59:59Z") };

/** Lets a background rebuild finish. */
const settle = () => new Promise<void>((r) => setImmediate(r));

describe("displayBadgeStats", () => {
  beforeEach(() => {
    lifetimeCalls.length = 0;
    ownedCalls.length = 0;
    held = false;
    hexesOwned = 5;
    clearDisplayBadgeStats();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("runs one lifetime build for callers that arrive together, whatever the case", async () => {
    held = true;
    const one = displayBadgeStats(A, [a], W51);
    const two = displayBadgeStats(a as `0x${string}`, [a], W51);
    await settle();
    release();
    expect(await one).toEqual(await two);
    expect(lifetimeCalls).toEqual([{ player: a, wallets: [a] }]);
  });

  it("reads the owned blocks fresh on every call, the rest from the copy", async () => {
    expect((await displayBadgeStats(A, [a], W51)).hexesOwned).toBe(5);
    // Another player took two blocks: nothing cleared the copy.
    hexesOwned = 3;
    const s = await displayBadgeStats(A, [a], W51);
    expect(s).toEqual({ totalRuns: 1, hexesOwned: 3, cityCount: 1, countryCount: 1 });
    expect(lifetimeCalls).toHaveLength(1);
    expect(ownedCalls).toHaveLength(2);
  });

  it("answers a copy up to an hour old at once and rebuilds it behind", async () => {
    await displayBadgeStats(A, [a], W51);
    vi.setSystemTime(Date.now() + 59 * MIN);
    expect((await displayBadgeStats(A, [a], W51)).totalRuns).toBe(1);
    await settle();
    expect(lifetimeCalls).toHaveLength(2);
    expect((await displayBadgeStats(A, [a], W51)).totalRuns).toBe(2);
  });

  it("waits for a new build once the copy is an hour old", async () => {
    await displayBadgeStats(A, [a], W51);
    vi.setSystemTime(Date.now() + 61 * MIN);
    expect((await displayBadgeStats(A, [a], W51)).totalRuns).toBe(2);
  });

  it("never answers a copy built before the close after it", async () => {
    vi.setSystemTime(new Date(W51.closesAt.getTime() - 5 * MIN));
    await displayBadgeStats(A, [a], W51);
    vi.setSystemTime(new Date(W51.closesAt.getTime() + 2 * MIN));
    expect((await displayBadgeStats(A, [a], W51)).totalRuns).toBe(2);
  });

  it("never answers a copy built before the close, even inside its fresh minute", async () => {
    vi.setSystemTime(new Date(W51.closesAt.getTime() - 10_000));
    await displayBadgeStats(A, [a], W51);
    vi.setSystemTime(new Date(W51.closesAt.getTime() + 5_000));
    expect((await displayBadgeStats(A, [a], W51)).totalRuns).toBe(2);
  });

  it("never uses a copy built for another challenge", async () => {
    await displayBadgeStats(A, [a], W51);
    expect((await displayBadgeStats(A, [a], W52)).totalRuns).toBe(2);
  });

  it("builds again after the player's own action drops the copy", async () => {
    await displayBadgeStats(A, [a], W51);
    forgetDisplayBadgeStats(A);
    expect((await displayBadgeStats(A, [a], W51)).totalRuns).toBe(2);
  });

  it("looks up the linked wallets when the caller did not", async () => {
    await displayBadgeStats(A);
    expect(lifetimeCalls[0]).toEqual({ player: a, wallets: [a] });
  });
});

describe("displayStaleUsable", () => {
  const kept = (closesAt: number | null, builtAt: number) => ({
    stats: {} as never,
    challengeId: "w51",
    closesAt,
    builtAt,
  });
  const close = W51.closesAt.getTime();

  it("allows a copy under an hour old before the close", () => {
    expect(displayStaleUsable(kept(close, close - 30 * MIN), 30 * MIN, close - MIN)).toBe(true);
  });
  it("refuses a copy an hour old or more", () => {
    expect(displayStaleUsable(kept(null, 0), 60 * MIN, 60 * MIN)).toBe(false);
  });
  it("refuses a copy built before the close, read after it", () => {
    expect(displayStaleUsable(kept(close, close - MIN), 2 * MIN, close + MIN)).toBe(false);
  });
  it("allows a copy built after the close", () => {
    expect(displayStaleUsable(kept(close, close + MIN), 2 * MIN, close + 3 * MIN)).toBe(true);
  });
});
