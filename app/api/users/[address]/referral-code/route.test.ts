import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hasKey: vi.fn(),
  ensurePlayer: vi.fn(),
  save: vi.fn(),
  recordInstall: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/ownerKey", () => ({ requestHasOwnerKey: mocks.hasKey }));
vi.mock("@/lib/players", () => ({ ensurePlayer: mocks.ensurePlayer }));
vi.mock("@/lib/referralCode", () => ({ saveCodeReferral: mocks.save }));
vi.mock("@/lib/installRecord", () => ({ recordInstall: mocks.recordInstall }));

import { resetCodeRateLimits } from "@/lib/referralCodeRateLimit";
import { POST } from "./route";

const ADDRESS = "0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856";
let ip = 0;

function call(body: unknown, opts: { ip?: string; address?: string } = {}) {
  const address = opts.address ?? ADDRESS;
  return POST(
    new Request(`https://www.miniklaim.fun/api/users/${address}/referral-code`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", "x-forwarded-for": opts.ip ?? `203.0.113.${++ip}` },
    }),
    { params: Promise.resolve({ address }) },
  );
}

describe("POST /api/users/:address/referral-code", () => {
  beforeEach(() => {
    resetCodeRateLimits();
    mocks.hasKey.mockReset().mockResolvedValue(true);
    mocks.ensurePlayer.mockReset().mockResolvedValue("p1");
    mocks.save.mockReset().mockResolvedValue({ saved: true, reason: "saved" });
    mocks.recordInstall.mockReset().mockResolvedValue(undefined);
  });

  it("saves a typed name, trimmed, without the @ and lowercased", async () => {
    const res = await call({ code: "  @Sharer_1 " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: true });
    expect(mocks.save).toHaveBeenCalledWith({}, { address: ADDRESS.toLowerCase(), ref: "sharer_1" });
    expect(mocks.recordInstall).toHaveBeenCalled();
  });

  it("gives the same answer for an unknown name and a refused one", async () => {
    mocks.save.mockResolvedValueOnce({ saved: false, reason: "unknown-ref" });
    const a = await call({ code: "nobody" });
    mocks.save.mockResolvedValueOnce({ saved: false, reason: "inviter-cap" });
    const b = await call({ code: "sharer_1" });
    const c = await call({ code: "not a name!" });
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect([await a.json(), await b.json(), await c.json()]).toEqual([{ saved: false }, { saved: false }, { saved: false }]);
    expect(mocks.recordInstall).not.toHaveBeenCalled();
  });

  it("needs the wallet's owner key", async () => {
    mocks.hasKey.mockResolvedValue(false);
    const res = await call({ code: "sharer_1" });
    expect(res.status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("rejects bad input", async () => {
    expect((await call({ code: "" })).status).toBe(400);
    expect((await call({ code: "sharer_1" }, { address: "0x123" })).status).toBe(400);
    expect((await call("not json")).status).toBe(400);
  });

  it("limits one IP to 5 tries in 10 minutes", async () => {
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await call({ code: "sharer_1" }, { ip: "198.51.100.7" })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("limits one player to 3 failed tries a day, from any IP", async () => {
    mocks.save.mockResolvedValue({ saved: false, reason: "unknown-ref" });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await call({ code: `guess_${i}` })).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(mocks.save).toHaveBeenCalledTimes(3);
  });
});
