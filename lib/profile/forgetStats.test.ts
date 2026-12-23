import { beforeEach, describe, expect, it, vi } from "vitest";

const cleared: string[] = [];
vi.mock("@/lib/profile/userStats", () => ({ forgetUserStats: (w: string) => cleared.push(`u:${w}`) }));
vi.mock("@/lib/onchain/displayBadgeStats", () => ({
  forgetDisplayBadgeStats: (w: string) => cleared.push(`b:${w}`),
}));
const addressesForPlayer = vi.fn(async (w: string) => [w, "0xlinked"]);
vi.mock("@/lib/players", () => ({ addressesForPlayer: (w: string) => addressesForPlayer(w) }));

const { forgetPlayerStats } = await import("./forgetStats");

describe("forgetPlayerStats", () => {
  beforeEach(() => {
    cleared.length = 0;
  });

  it("clears the wallet that ran at once, then its linked wallets", async () => {
    const done = forgetPlayerStats("0xran");
    expect(cleared).toEqual(["u:0xran", "b:0xran"]);
    await done;
    expect(cleared).toContain("u:0xlinked");
    expect(cleared).toContain("b:0xlinked");
  });

  it("never throws when the linked wallets cannot be read", async () => {
    addressesForPlayer.mockRejectedValueOnce(new Error("db down"));
    await expect(forgetPlayerStats("0xran")).resolves.toBeUndefined();
    expect(cleared).toEqual(["u:0xran", "b:0xran"]);
  });
});
