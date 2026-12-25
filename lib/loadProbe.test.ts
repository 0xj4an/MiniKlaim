import { describe, expect, it } from "vitest";
import { summarizeMemory, summarizeMinute, timed } from "@/lib/loadProbe";

describe("summarizeMinute", () => {
  it("splits pool wait from the database's own time", () => {
    const line = summarizeMinute(
      [
        { pool: 3, direct: 2 },
        { pool: 2400, direct: 3 },
        { pool: 5, direct: 4 },
      ],
      { p99: 40e6, max: 120e6 },
    );
    expect(line).toEqual({
      probes: 3,
      poolP50Ms: 5,
      poolMaxMs: 2400,
      directP50Ms: 3,
      directMaxMs: 4,
      waitMaxMs: 2397,
      failed: 0,
      loopP99Ms: 40,
      loopMaxMs: 120,
      lockWaitersMax: 0,
      lockWaitMaxMs: 0,
      lockProbes: 0,
    });
  });

  it("reports backends waiting on a lock: most at once, longest, probes that saw any", () => {
    const line = summarizeMinute(
      [
        { pool: 3, direct: 2, lock: { waiters: 0, maxMs: 0 } },
        { pool: 3, direct: 2, lock: { waiters: 3, maxMs: 4200.4 } },
        { pool: 3, direct: 2, lock: { waiters: 1, maxMs: 900 } },
        // Lock read failed or not done yet.
        { pool: 3, direct: 2 },
      ],
      { p99: 0, max: 0 },
    );
    expect(line.lockWaitersMax).toBe(3);
    expect(line.lockWaitMaxMs).toBe(4200);
    expect(line.lockProbes).toBe(2);
  });

  it("gives zeros for a minute with no probe", () => {
    const line = summarizeMinute([], { p99: Number.NaN, max: 0 });
    expect(line.probes).toBe(0);
    expect(line.poolMaxMs).toBe(0);
    expect(line.waitMaxMs).toBe(0);
    expect(line.loopP99Ms).toBe(0);
  });
});

describe("summarizeMinute with failures", () => {
  it("counts failed probes and keeps them out of the timings", () => {
    const line = summarizeMinute(
      [
        { pool: 1, direct: 1, failed: true },
        { pool: 40, direct: 2 },
      ],
      { p99: 0, max: 0 },
    );
    expect(line.failed).toBe(1);
    expect(line.poolMaxMs).toBe(40);
    expect(line.waitMaxMs).toBe(38);
  });
});

describe("timed", () => {
  it("reports a failed query instead of throwing", async () => {
    const clock = [0, 7];
    const work = Promise.reject(new Error("down"));
    expect(await timed(work, () => clock.shift() ?? 7)).toEqual({
      ms: 7,
      failed: true,
    });
  });

  it("times a query that answers", async () => {
    expect((await timed(Promise.resolve(1))).failed).toBe(false);
  });
});

describe("summarizeMemory", () => {
  it("adds up the minute's GC pauses and reports memory in MB", () => {
    expect(
      summarizeMemory([1.4, 20.6, 3], { heapUsed: 300 * 1024 * 1024, rss: 512.4 * 1024 * 1024 }),
    ).toEqual({ heapUsedMb: 300, rssMb: 512, gcMs: 25, gcCount: 3, gcMaxMs: 21 });
  });

  it("is zero for a minute with no GC", () => {
    expect(summarizeMemory([], { heapUsed: 0, rss: 0 })).toEqual({
      heapUsedMb: 0,
      rssMb: 0,
      gcMs: 0,
      gcCount: 0,
      gcMaxMs: 0,
    });
  });
});
