import { afterEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn(async () => [] as unknown[]);
vi.mock("@/lib/db", () => ({ db: { execute: () => execute() } }));

const KEY = Symbol.for("miniklaim.statsAnalytics");

async function fresh() {
  delete (globalThis as unknown as Record<symbol, unknown>)[KEY];
  vi.resetModules();
  return import("@/lib/stats/analytics");
}

afterEach(() => {
  execute.mockClear();
  vi.useRealTimers();
});

describe("getAnalytics (B023)", () => {
  it("builds once and stamps the copy", async () => {
    const { getAnalytics } = await fresh();
    const a = await getAnalytics();
    const calls = execute.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    const b = await getAnalytics();
    expect(execute.mock.calls.length).toBe(calls);
    expect(b).toBe(a);
    expect(Number.isNaN(Date.parse(a.computedAt))).toBe(false);
  });

  it("serves the old copy at once after 15 min and refreshes it behind", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { getAnalytics } = await fresh();
    const first = await getAnalytics();
    const calls = execute.mock.calls.length;
    vi.setSystemTime(Date.now() + 15 * 60_000 + 1);
    const stale = await getAnalytics();
    expect(stale).toBe(first);
    expect(execute.mock.calls.length).toBeGreaterThan(calls);
  });

  it("shares one cache between two loads of the module", async () => {
    const one = await fresh();
    await one.getAnalytics();
    const calls = execute.mock.calls.length;
    vi.resetModules();
    const two = await import("@/lib/stats/analytics");
    await two.getAnalytics();
    expect(execute.mock.calls.length).toBe(calls);
  });
});

describe("limitConcurrency (B023)", () => {
  it("never runs more than the limit and keeps every result", async () => {
    const { limitConcurrency } = await fresh();
    const run = limitConcurrency(2);
    let active = 0;
    let peak = 0;
    const task = (v: number) => async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active -= 1;
      return v;
    };
    const out = await Promise.all([1, 2, 3, 4, 5].map((v) => run(task(v))));
    expect(out).toEqual([1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
  });

  it("goes on after a failed task", async () => {
    const { limitConcurrency } = await fresh();
    const run = limitConcurrency(1);
    const failed = run(async () => {
      throw new Error("x");
    });
    const ok = run(async () => 7);
    await expect(failed).rejects.toThrow("x");
    await expect(ok).resolves.toBe(7);
  });

  it("builds with at most 2 queries in flight", async () => {
    let active = 0;
    let peak = 0;
    execute.mockImplementation(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active -= 1;
      return [];
    });
    const { getAnalytics } = await fresh();
    await getAnalytics();
    expect(execute.mock.calls.length).toBeGreaterThan(20);
    expect(peak).toBe(2);
    execute.mockImplementation(async () => []);
  });
});

describe("warmAnalytics (B023)", () => {
  it("waits 2 to 3 minutes before it builds", async () => {
    const { warmAnalytics } = await fresh();
    const waits: number[] = [];
    let builtBeforeWait = false;
    await warmAnalytics({
      sleep: async (ms) => {
        builtBeforeWait = execute.mock.calls.length > 0;
        waits.push(ms);
      },
    });
    expect(builtBeforeWait).toBe(false);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(120_000);
    expect(waits[0]).toBeLessThan(180_000);
    expect(execute.mock.calls.length).toBeGreaterThan(0);
  });
});

describe("analyticsForRequest", () => {
  it("answers null within the wait while the first build runs, then the copy", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    execute.mockImplementation(async () => {
      await gate;
      return [];
    });
    try {
      const { analyticsForRequest } = await fresh();
      const t0 = Date.now();
      expect(await analyticsForRequest(50)).toBeNull();
      expect(Date.now() - t0).toBeLessThan(1_000);
      // A second caller during the same build does not start another one.
      const calls = execute.mock.calls.length;
      expect(await analyticsForRequest(20)).toBeNull();
      expect(execute.mock.calls.length).toBe(calls);
      release();
      await new Promise((r) => setTimeout(r, 20));
      const copy = await analyticsForRequest(50);
      expect(copy).not.toBeNull();
      expect(Number.isNaN(Date.parse(copy!.computedAt))).toBe(false);
    } finally {
      execute.mockImplementation(async () => []);
    }
  });

  it("answers an existing copy at once", async () => {
    const { analyticsForRequest, getAnalytics } = await fresh();
    const a = await getAnalytics();
    expect(await analyticsForRequest(1)).toBe(a);
  });
});
