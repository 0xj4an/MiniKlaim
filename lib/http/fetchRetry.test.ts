import { describe, expect, it } from "vitest";
import { fetchRetrying503, retryWaitMs } from "./fetchRetry";

function answers(...statuses: number[]) {
  const calls: string[] = [];
  let i = 0;
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    const status = statuses[Math.min(i++, statuses.length - 1)];
    return new Response("{}", { status, headers: status === 503 ? { "Retry-After": "3" } : {} });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("fetchRetrying503", () => {
  it("returns the first answer when it is not a 503", async () => {
    const f = answers(200);
    const res = await fetchRetrying503("/api/hexes?owner=x", { fetchImpl: f.fetchImpl, sleep: async () => {} });
    expect(res.status).toBe(200);
    expect(f.calls).toHaveLength(1);
  });

  it("asks again after a 503 and returns the good answer", async () => {
    const f = answers(503, 200);
    const waits: number[] = [];
    const res = await fetchRetrying503("/u", {
      fetchImpl: f.fetchImpl,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(res.status).toBe(200);
    expect(f.calls).toHaveLength(2);
    expect(waits).toEqual([3000]);
  });

  it("stops after three asks and hands back the 503", async () => {
    const f = answers(503, 503, 503, 200);
    const res = await fetchRetrying503("/u", { fetchImpl: f.fetchImpl, sleep: async () => {} });
    expect(res.status).toBe(503);
    expect(f.calls).toHaveLength(3);
  });

  it("does not retry a 500", async () => {
    const f = answers(500, 200);
    const res = await fetchRetrying503("/u", { fetchImpl: f.fetchImpl, sleep: async () => {} });
    expect(res.status).toBe(500);
    expect(f.calls).toHaveLength(1);
  });

  it("stops when the page is gone", async () => {
    const f = answers(503, 200);
    let gone = false;
    const res = await fetchRetrying503("/u", {
      fetchImpl: f.fetchImpl,
      sleep: async () => {
        gone = true;
      },
      cancelled: () => gone,
    });
    expect(res.status).toBe(503);
    expect(f.calls).toHaveLength(1);
  });
});

describe("retryWaitMs", () => {
  it("follows Retry-After within 1 to 10 s", () => {
    expect(retryWaitMs("3")).toBe(3000);
    expect(retryWaitMs("0")).toBe(3000);
    expect(retryWaitMs(null)).toBe(3000);
    expect(retryWaitMs("junk")).toBe(3000);
    expect(retryWaitMs("120")).toBe(10000);
    expect(retryWaitMs("0.2")).toBe(1000);
  });
});

describe("fetchRetrying503 init", () => {
  it("passes the same init to every ask", async () => {
    const inits: Array<RequestInit | undefined> = [];
    let n = 0;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      inits.push(init);
      n += 1;
      return new Response(null, { status: n === 1 ? 503 : 200 });
    }) as unknown as typeof fetch;
    const res = await fetchRetrying503("/api/challenges/current", {
      init: { cache: "no-store" },
      fetchImpl,
      sleep: async () => undefined,
    });
    expect(res.status).toBe(200);
    expect(inits).toEqual([{ cache: "no-store" }, { cache: "no-store" }]);
  });
});
