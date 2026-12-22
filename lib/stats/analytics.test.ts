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
