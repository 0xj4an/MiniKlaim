import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetLinkCheckRateLimit } from "@/lib/linkCheckRateLimit";

const check = vi.hoisted(() => vi.fn());
vi.mock("@/lib/players", () => ({ checkLinkCode: check }));

import { POST } from "./route";

const ADDRESS = "0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856";

function req(body: unknown, ip = "203.0.113.7", chain = "celo"): Request {
  return new Request(`https://www.miniklaim.fun/api/link/check?chain=${chain}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
  });
}

describe("POST /api/link/check", () => {
  beforeEach(() => {
    resetLinkCheckRateLimit();
    check.mockReset().mockResolvedValue({ ok: true });
  });

  it("answers 200 for a usable code, with the code normalised", async () => {
    const res = await POST(req({ code: "  abcd1234 ", address: ADDRESS }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(check).toHaveBeenCalledWith("ABCD1234", "celo", ADDRESS);
  });

  it("answers 404 for a wrong or expired code", async () => {
    check.mockResolvedValue({ ok: false, reason: "bad-code" });
    const res = await POST(req({ code: "ABCD1234", address: ADDRESS }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "bad-code" });
  });

  it("answers 409 when the wallet already belongs to the code's player", async () => {
    check.mockResolvedValue({ ok: false, reason: "same-player" });
    const res = await POST(req({ code: "ABCD1234", address: ADDRESS }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "same-player" });
  });

  it("answers 400 to a missing code, a bad address or no body", async () => {
    for (const body of [
      { address: ADDRESS },
      { code: "ABCD1234", address: "0x1234" },
      { code: 42, address: ADDRESS },
      "",
    ]) {
      const res = await POST(req(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "missing fields" });
    }
    expect(check).not.toHaveBeenCalled();
  });

  it("limits each IP to 20 checks a minute, not other IPs", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await POST(req({ code: "ABCD1234", address: ADDRESS }))).status).toBe(200);
    }
    const blocked = await POST(req({ code: "ABCD1234", address: ADDRESS }));
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "rate-limited" });
    expect(check).toHaveBeenCalledTimes(20);
    const otherIp = await POST(req({ code: "ABCD1234", address: ADDRESS }, "198.51.100.9"));
    expect(otherIp.status).toBe(200);
  });
});
