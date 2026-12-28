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

import { submitReferral } from "./referral";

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
