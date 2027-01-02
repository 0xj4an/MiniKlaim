import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hasKey: vi.fn(), page: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/ownerKey", () => ({ requestHasOwnerKey: mocks.hasKey }));
vi.mock("@/lib/leaderboardPage", () => ({ MAX_PAGE: 100, getLeaderboardPage: mocks.page }));

import { GET } from "./route";

const SHOWN = "0x" + "a1".repeat(20); // the wallet the board shows for the player
const ALT = "0x" + "b2".repeat(20); // a second wallet of the same player
const LONE = "0x" + "c3".repeat(20); // a player with one wallet
const row = (address: string, rank: number) => ({ groupKey: address === LONE ? LONE : "p1", rank, address, username: null, hexCount: 5 });

function call(me: string, key?: string) {
  return GET(new Request(`https://www.miniklaim.fun/api/leaderboard?limit=1&me=${me}`, {
    headers: key ? { "x-owner-key": key } : {},
  }));
}

describe("GET /api/leaderboard pinned row", () => {
  beforeEach(() => {
    mocks.hasKey.mockReset().mockResolvedValue(false);
    mocks.page.mockReset().mockResolvedValue({
      entries: [],
      ranking: {
        byGroup: new Map([["p1", row(SHOWN, 40)], [LONE, row(LONE, 41)]]),
        groupOf: new Map([[SHOWN, "p1"], [ALT, "p1"], [LONE, LONE]]),
      },
    });
  });

  it("pins the shown wallet and a single-wallet player without any key", async () => {
    expect((await (await call(SHOWN)).json()).me).toMatchObject({ rank: 40, address: SHOWN });
    expect((await (await call(LONE)).json()).me).toMatchObject({ rank: 41, address: LONE });
    expect(mocks.hasKey).not.toHaveBeenCalled();
  });

  it("does not tell a stranger which player a second wallet belongs to", async () => {
    const res = await call(ALT);
    expect((await res.json()).me).toBeNull();
    expect(mocks.hasKey).toHaveBeenCalledWith(expect.any(Request), ALT);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("pins the player's row for the second wallet's own phone", async () => {
    mocks.hasKey.mockResolvedValue(true);
    expect((await (await call(ALT, "k")).json()).me).toMatchObject({ rank: 40, address: SHOWN });
  });
});
