import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GLOBAL_BAD_CODES_PER_HOUR,
  noteBadLinkCode,
  resetLinkRedeemRateLimit,
} from "@/lib/linkRedeemRateLimit";

const redeem = vi.hoisted(() => vi.fn());
const warn = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({
  createLogger: () => ({ debug() {}, info() {}, warn, error() {} }),
}));
vi.mock("@/lib/players", () => ({ redeemLinkCode: redeem }));
const forgetStats = vi.hoisted(() => vi.fn());
vi.mock("@/lib/onchain/displayBadgeStats", () => ({ forgetAllDisplayBadgeStats: forgetStats }));

import { POST } from "./route";

const TX = `0x${"ab".repeat(32)}`;

function req(ip = "203.0.113.7", code = "ABCD1234"): Request {
  return new Request("https://www.miniklaim.fun/api/link/redeem?chain=celo", {
    method: "POST",
    body: JSON.stringify({ code, txHash: TX }),
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
  });
}

describe("POST /api/link/redeem", () => {
  beforeEach(() => {
    resetLinkRedeemRateLimit();
    redeem.mockReset().mockResolvedValue({ ok: true });
    forgetStats.mockReset();
  });

  it("links with a good code", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(redeem).toHaveBeenCalledWith("ABCD1234", "celo", TX);
    // The card's badge stats count every linked wallet: dropped at once.
    expect(forgetStats).toHaveBeenCalledTimes(1);
  });

  it("stops guessing after 10 wrong codes from one address (B018)", async () => {
    redeem.mockResolvedValue({ ok: false, reason: "bad-code" });
    for (let i = 0; i < 10; i++) expect((await POST(req())).status).toBe(404);
    const res = await POST(req());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate-limited" });
    expect(redeem).toHaveBeenCalledTimes(10);
    // Another address is not affected.
    expect((await POST(req("198.51.100.4"))).status).toBe(404);
  });

  it("does not count pending retries as wrong codes", async () => {
    redeem.mockResolvedValue({ ok: false, reason: "tx-pending" });
    for (let i = 0; i < 20; i++) expect((await POST(req())).status).toBe(202);
  });

  it("caps every request at 30 a minute per address", async () => {
    redeem.mockResolvedValue({ ok: false, reason: "tx-pending" });
    for (let i = 0; i < 30; i++) await POST(req());
    expect((await POST(req())).status).toBe(429);
  });

  it("keys on the real address, not one the caller put first", async () => {
    redeem.mockResolvedValue({ ok: false, reason: "bad-code" });
    for (let i = 0; i < 10; i++) await POST(req(`10.0.0.${i}, 102.92.54.111`));
    expect((await POST(req("10.9.9.9, 102.92.54.111"))).status).toBe(429);
  });

  it("answers 410 for a code that expired before its tx, and does not count it as a wrong code", async () => {
    redeem.mockResolvedValue({ ok: false, reason: "expired" });
    for (let i = 0; i < 12; i++) expect((await POST(req("102.92.54.112"))).status).toBe(410);
  });

  it("counts a whole IPv6 /64 as one address", async () => {
    redeem.mockResolvedValue({ ok: false, reason: "bad-code" });
    for (let i = 0; i < 10; i++) await POST(req(`2001:db8:5:6::${i + 1}`));
    expect((await POST(req("2001:db8:5:6:ffff::1"))).status).toBe(429);
  });

  it("only reports, never blocks, past the hourly wrong-code ceiling", async () => {
    warn.mockReset();
    const at = Date.now();
    for (let i = 0; i <= GLOBAL_BAD_CODES_PER_HOUR + 50; i++) {
      noteBadLinkCode(`198.18.${i >> 8}.${i & 255}`, at);
    }
    expect((await POST(req("203.0.113.99"))).status).toBe(200);
    // Once for the hour, however far past the ceiling it goes.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      "link redeem: many wrong codes this hour",
      expect.objectContaining({ count: GLOBAL_BAD_CODES_PER_HOUR + 1 }),
    );
  });
});
