import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hasKey: vi.fn(),
  ensurePlayer: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/ownerKey", () => ({ requestHasOwnerKey: mocks.hasKey }));
vi.mock("@/lib/players", () => ({ ensurePlayer: mocks.ensurePlayer }));
vi.mock("@/lib/referrals", () => ({ saveReferral: mocks.save }));

import { POST } from "./route";

const ADDRESS = "0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856";

function call(body: unknown, address = ADDRESS) {
  return POST(
    new Request(`https://www.miniklaim.fun/api/users/${address}/referral`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ address }) },
  );
}

describe("POST /api/users/:address/referral", () => {
  beforeEach(() => {
    mocks.hasKey.mockReset().mockResolvedValue(true);
    mocks.ensurePlayer.mockReset().mockResolvedValue("p1");
    mocks.save.mockReset().mockResolvedValue({ saved: true, reason: "saved" });
  });

  it("saves for the owner of the wallet, with the name normalised", async () => {
    const res = await call({ ref: " Sharer_1 " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: true });
    expect(mocks.save).toHaveBeenCalledWith(
      {},
      { address: ADDRESS.toLowerCase(), ref: "sharer_1", src: null, clickedAt: null },
    );
    expect(mocks.ensurePlayer).toHaveBeenCalledWith(ADDRESS.toLowerCase(), 42220);
  });

  it("passes the source and a recent click time, and drops bad ones", async () => {
    const clicked = new Date(Date.now() - 60_000).toISOString();
    await call({ ref: "sharer_1", src: "WA", clickedAt: clicked });
    expect(mocks.save).toHaveBeenLastCalledWith(
      {},
      { address: ADDRESS.toLowerCase(), ref: "sharer_1", src: "wa", clickedAt: new Date(clicked) },
    );
    await call({ ref: "sharer_1", src: "tiktok", clickedAt: "2020-01-01T00:00:00Z" });
    expect(mocks.save).toHaveBeenLastCalledWith(
      {},
      { address: ADDRESS.toLowerCase(), ref: "sharer_1", src: "other", clickedAt: null },
    );
  });

  it("answers saved false when it does not apply", async () => {
    mocks.save.mockResolvedValue({ saved: false, reason: "has-runs" });
    const res = await call({ ref: "sharer_1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: false });
  });

  it("refuses a phone without the owner key", async () => {
    mocks.hasKey.mockResolvedValue(false);
    const res = await call({ ref: "sharer_1" });
    expect(res.status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("refuses bad input before anything else", async () => {
    for (const [body, address] of [
      [{ ref: "a" }, ADDRESS],
      [{ ref: "has space" }, ADDRESS],
      [{}, ADDRESS],
      ["", ADDRESS],
      [{ ref: "sharer_1" }, "0x1234"],
    ] as const) {
      expect((await call(body, address)).status).toBe(400);
    }
    expect(mocks.hasKey).not.toHaveBeenCalled();
  });
});
