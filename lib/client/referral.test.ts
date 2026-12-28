import { afterEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ visit: null as { ref: string; src: string } | null, cleared: 0 }));
vi.mock("@/lib/client/ref", () => ({
  pendingRef: () => store.visit,
  clearRef: () => {
    store.cleared += 1;
    store.visit = null;
  },
}));
vi.mock("@/lib/wallet/ownerKey", () => ({ ownerKeyHeaders: async () => ({}) }));
vi.mock("@/lib/client/installId", () => ({ installId: () => null }));
vi.mock("@/lib/analytics", () => ({ track: () => {} }));

import { submitReferral, submitReferralCode } from "./referral";

const ADDR = "0x00000000000000000000000000000000000000a1";
const answer = (status: number, body: unknown = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("submitReferral", () => {
  afterEach(() => {
    store.visit = null;
    store.cleared = 0;
  });

  it("is done with nothing stored, without a request", async () => {
    const f = answer(200);
    expect(await submitReferral(ADDR, f)).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("is done and clears on 200 and on 400", async () => {
    store.visit = { ref: "runner_one", src: "wa" };
    expect(await submitReferral(ADDR, answer(200, { saved: true }))).toBe(true);
    store.visit = { ref: "runner_one", src: "wa" };
    expect(await submitReferral(ADDR, answer(400))).toBe(true);
    expect(store.cleared).toBe(2);
  });

  it("asks for a retry and keeps the ref on 403, 5xx and no network", async () => {
    for (const f of [
      answer(403),
      answer(503),
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }) as unknown as typeof fetch,
    ]) {
      store.visit = { ref: "runner_one", src: "wa" };
      expect(await submitReferral(ADDR, f)).toBe(false);
      expect(store.visit).not.toBeNull();
    }
    expect(store.cleared).toBe(0);
  });
});

describe("submitReferralCode", () => {
  afterEach(() => {
    store.visit = null;
    store.cleared = 0;
  });

  it("sends the raw text to the code route", async () => {
    const f = answer(200, { saved: true });
    expect(await submitReferralCode(ADDR, " @Ada ", f)).toEqual({ kind: "saved" });
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`/api/users/${ADDR}/referral-code`);
    expect(JSON.parse(init.body)).toEqual({ code: " @Ada " });
  });

  it("drops a waiting link ref once a code is saved", async () => {
    store.visit = { ref: "runner_one", src: "wa" };
    await submitReferralCode(ADDR, "ada", answer(200, { saved: true }));
    expect(store.cleared).toBe(1);
    store.visit = { ref: "runner_one", src: "wa" };
    await submitReferralCode(ADDR, "ada", answer(200, { saved: false }));
    expect(store.cleared).toBe(1);
  });

  it("maps every answer to one result", async () => {
    expect(await submitReferralCode(ADDR, "x", answer(200, { saved: false }))).toEqual({ kind: "not-saved" });
    expect(await submitReferralCode(ADDR, "x", answer(400))).toEqual({ kind: "not-saved" });
    expect(await submitReferralCode(ADDR, "x", answer(429, { code: "rate-limited" }))).toEqual({ kind: "rate-limited" });
    expect(await submitReferralCode(ADDR, "x", answer(403, { code: "proof-needed" }))).toEqual({
      kind: "proof-needed",
      replaced: false,
    });
    expect(await submitReferralCode(ADDR, "x", answer(500))).toEqual({ kind: "error" });
    const offline = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await submitReferralCode(ADDR, "x", offline)).toEqual({ kind: "error" });
  });
});
