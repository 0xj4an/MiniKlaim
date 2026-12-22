import { describe, expect, it } from "vitest";
import { fetchVoucherPatiently, retryAfterMs } from "./voucherWait";

function clock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const offline = (e: unknown) => e instanceof TypeError;
const url = "/api/runs/r1/claim-all/voucher?chain=celo";
const init = { method: "POST" };

describe("retryAfterMs", () => {
  it("reads retryAfter seconds, clamped to 1-10, default 3", () => {
    expect(retryAfterMs({ status: "pending", retryAfter: 2 })).toBe(2000);
    expect(retryAfterMs({ retryAfter: 0 })).toBe(1000);
    expect(retryAfterMs({ retryAfter: 60 })).toBe(10_000);
    expect(retryAfterMs({ retryAfter: "5" })).toBe(3000);
    expect(retryAfterMs(null)).toBe(3000);
  });
});

describe("fetchVoucherPatiently", () => {
  it("returns a final answer at once", async () => {
    const c = clock();
    const out = await fetchVoucherPatiently(url, init, async () => json(200, { nonce: "1" }), offline, c);
    expect(out.res.status).toBe(200);
    expect(out.tries).toBe(1);
    expect(out.waitedMs).toBe(0);
  });

  it("asks again after a pending 202 until the voucher is ready", async () => {
    const c = clock();
    const answers = [json(202, { status: "pending", retryAfter: 4 }), json(202, { status: "pending", retryAfter: 4 }), json(200, { nonce: "1" })];
    const out = await fetchVoucherPatiently(url, init, async () => answers.shift()!, offline, c);
    expect(out.res.status).toBe(200);
    expect(out.tries).toBe(3);
    expect(out.waitedMs).toBe(8000);
  });

  it("rides out a lost answer and a 504", async () => {
    const c = clock();
    let n = 0;
    const out = await fetchVoucherPatiently(url, init, async () => {
      n += 1;
      if (n === 1) throw new TypeError("Load failed");
      if (n === 2) return json(504, {});
      return json(200, { nonce: "1" });
    }, offline, c);
    expect(out.res.status).toBe(200);
    expect(out.tries).toBe(3);
  });

  it("hands back the last 202 when the budget runs out", async () => {
    const c = clock();
    const out = await fetchVoucherPatiently(url, init, async () => json(202, { status: "pending", retryAfter: 10 }), offline, c);
    expect(out.res.status).toBe(202);
    expect(out.waitedMs).toBeLessThanOrEqual(45_000);
    expect(out.tries).toBe(5);
  });

  it("throws the network error again when the budget runs out offline", async () => {
    const c = clock();
    await expect(
      fetchVoucherPatiently(url, init, async () => {
        throw new TypeError("Load failed");
      }, offline, c),
    ).rejects.toThrow("Load failed");
  });

  it("does not retry other errors or answers", async () => {
    const c = clock();
    let n = 0;
    const out = await fetchVoucherPatiently(url, init, async () => {
      n += 1;
      return json(409, { error: "nothing" });
    }, offline, c);
    expect(out.res.status).toBe(409);
    expect(n).toBe(1);
    await expect(
      fetchVoucherPatiently(url, init, async () => {
        throw new Error("boom");
      }, offline, c),
    ).rejects.toThrow("boom");
  });
});
