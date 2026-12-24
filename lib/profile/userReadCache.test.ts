import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/players", () => ({
  addressesForPlayer: vi.fn(async (a: string) => [
    a,
    "0x00000000000000000000000000000000000000b2",
  ]),
}));

const { userRead, forgetUserRead, forgetAllUserReads } =
  await import("./userReadCache");
const A = "0xAbC0000000000000000000000000000000000001";
const B = "0x00000000000000000000000000000000000000b2";

let builds = 0;
let name: string | null = "one";
const build = vi.fn(async (lower: string) => {
  builds++;
  return { user: name === null ? null : { address: lower, username: name } };
});
const settle = () => new Promise((r) => setImmediate(r));

describe("user read copy", () => {
  beforeEach(() => {
    builds = 0;
    name = "one";
    forgetAllUserReads();
  });

  it("builds once within the minute, per chain", async () => {
    await userRead(A, 42220, build);
    await userRead(A.toLowerCase(), 42220, build);
    expect(builds).toBe(1);
    await userRead(A, 1868, build);
    expect(builds).toBe(2);
  });

  it("after the minute answers the old copy at once and rebuilds behind it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await userRead(A, 42220, build);
      name = "two";
      vi.setSystemTime(Date.now() + 61_000);
      expect((await userRead(A, 42220, build)).user).toMatchObject({
        username: "one",
      });
      await settle();
      expect((await userRead(A, 42220, build)).user).toMatchObject({
        username: "two",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("never keeps an answer with no player", async () => {
    name = null;
    expect((await userRead(A, 42220, build)).user).toBeNull();
    name = "new";
    expect((await userRead(A, 42220, build)).user).toMatchObject({
      username: "new",
    });
    expect(builds).toBe(2);
  });

  it("the player's own change shows at once, on linked wallets and every chain", async () => {
    await userRead(A, 42220, build);
    await userRead(B, 1868, build);
    name = "renamed";
    await forgetUserRead(A);
    expect((await userRead(A, 42220, build)).user).toMatchObject({
      username: "renamed",
    });
    expect((await userRead(B, 1868, build)).user).toMatchObject({
      username: "renamed",
    });
  });
});
