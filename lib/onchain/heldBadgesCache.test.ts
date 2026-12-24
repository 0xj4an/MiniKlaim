import { beforeEach, describe, expect, it, vi } from "vitest";

let reads = 0;
let held: number[] = [1];
vi.mock("@/lib/onchain/playerHeldBadges", () => ({
  badgeIdsHeldByPlayer: vi.fn(async () => {
    reads++;
    return [...held];
  }),
}));
vi.mock("@/lib/players", () => ({
  addressesForPlayer: vi.fn(async (a: string) => [
    a,
    "0x00000000000000000000000000000000000000b2",
  ]),
}));

const { heldBadgeIds, expectBadgeClaim, clearHeldBadges } =
  await import("./heldBadgesCache");
const A = "0xAbC0000000000000000000000000000000000001";
const B = "0x00000000000000000000000000000000000000b2";

const settle = () => new Promise((r) => setImmediate(r));

describe("held badges copy", () => {
  beforeEach(() => {
    reads = 0;
    held = [1];
    clearHeldBadges();
  });

  it("reads the chain once within the minute, per chain", async () => {
    await heldBadgeIds(A, "celo");
    await heldBadgeIds(A.toLowerCase(), "celo");
    expect(reads).toBe(1);
    await heldBadgeIds(A, "soneium");
    expect(reads).toBe(2);
  });

  it("after the minute answers the old list at once and refreshes behind it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await heldBadgeIds(A, "celo");
      held = [1, 2];
      vi.setSystemTime(Date.now() + 61_000);
      expect(await heldBadgeIds(A, "celo")).toEqual([1]);
      await settle();
      expect(await heldBadgeIds(A, "celo")).toEqual([1, 2]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("past 30 minutes waits for a fresh read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await heldBadgeIds(A, "celo");
      held = [1, 2];
      vi.setSystemTime(Date.now() + 30 * 60_000);
      expect(await heldBadgeIds(A, "celo")).toEqual([1, 2]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("after the player's own claim, reads on every linked wallet go to the chain", async () => {
    await heldBadgeIds(A, "celo");
    await heldBadgeIds(B, "celo");
    expect(reads).toBe(2);
    await expectBadgeClaim(A);
    held = [1, 7];
    expect(await heldBadgeIds(A, "celo")).toEqual([1, 7]);
    expect(await heldBadgeIds(B, "celo")).toEqual([1, 7]);
    expect(reads).toBe(4);
  });

  it("the fresh window ends after five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await expectBadgeClaim(A);
      await heldBadgeIds(A, "celo");
      vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
      await heldBadgeIds(A, "celo"); // copy past the minute: refreshed once
      await settle();
      await heldBadgeIds(A, "celo"); // fresh copy kept again, no extra read
      await heldBadgeIds(A, "celo");
      expect(reads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
