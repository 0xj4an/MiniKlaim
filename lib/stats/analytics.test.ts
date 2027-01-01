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

describe("the stats_snapshot row (p95 fix 2)", () => {
  const row = {
    payload: { totalPlayers: 7, hexesContract: "0xold", badgesContract: "0xold" },
    builtAt: new Date(Date.now() - 5 * 60_000),
  };

  it("serves the row the settle loop wrote and runs no aggregate", async () => {
    execute.mockImplementationOnce(async () => [row]);
    const { getAnalytics } = await fresh();
    const a = await getAnalytics();
    expect(execute.mock.calls.length).toBe(1);
    expect(a.totalPlayers).toBe(7);
    expect(a.computedAt).toBe(row.builtAt.toISOString());
    // The addresses come from this process, not from the row.
    expect(a.hexesContract).not.toBe("0xold");
    expect(a.badgesContract).not.toBe("0xold");
  });

  it("builds live when the row is missing or cannot be read", async () => {
    execute.mockImplementationOnce(async () => {
      throw new Error('relation "stats_snapshot" does not exist');
    });
    const { getAnalytics } = await fresh();
    const a = await getAnalytics();
    expect(execute.mock.calls.length).toBeGreaterThan(20);
    expect(Number.isNaN(Date.parse(a.computedAt))).toBe(false);
  });

  it("builds live when the row is older than 45 minutes (settle loop stopped)", async () => {
    execute.mockImplementationOnce(async () => [
      { ...row, builtAt: new Date(Date.now() - 46 * 60_000) },
    ]);
    const { getAnalytics } = await fresh();
    const a = await getAnalytics();
    expect(execute.mock.calls.length).toBeGreaterThan(20);
    expect(a.totalPlayers).toBe(0);
    expect(Date.now() - Date.parse(a.computedAt)).toBeLessThan(60_000);
  });

  it("re-reads the row after a minute, without building live again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { getAnalytics } = await fresh();
    await getAnalytics(); // no row: one read plus the live build
    const calls = execute.mock.calls.length;
    execute.mockImplementationOnce(async () => [row]);
    vi.setSystemTime(Date.now() + 61_000);
    await getAnalytics(); // stale copy now, the read runs behind it
    await vi.waitFor(async () => expect((await getAnalytics()).totalPlayers).toBe(7));
    // One more query: the row read. The live build did not run again.
    expect(execute.mock.calls.length).toBe(calls + 1);
  });
});

describe("writeAnalyticsSnapshot", () => {
  it("skips a row younger than 15 minutes", async () => {
    const { writeAnalyticsSnapshot } = await fresh();
    const database = { execute: vi.fn(async () => [{ ageMs: 60_000 }]) };
    expect(await writeAnalyticsSnapshot(database)).toBe(false);
    expect(database.execute).toHaveBeenCalledTimes(1);
  });

  it("builds on the pool it is given and writes the row", async () => {
    const { writeAnalyticsSnapshot } = await fresh();
    const database = { execute: vi.fn(async () => [] as unknown[]) };
    expect(await writeAnalyticsSnapshot(database)).toBe(true);
    // Age check, the aggregates, the upsert; none on the app's pool.
    expect(database.execute.mock.calls.length).toBeGreaterThan(22);
    expect(execute).not.toHaveBeenCalled();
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
  it("waits 10 to 11 minutes before it builds", async () => {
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
    expect(waits[0]).toBeGreaterThanOrEqual(600_000);
    expect(waits[0]).toBeLessThan(660_000);
    expect(execute.mock.calls.length).toBeGreaterThan(0);
  });
});
