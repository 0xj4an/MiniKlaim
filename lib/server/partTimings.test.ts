import { describe, expect, it, vi } from "vitest";
import { createPartTimings, summarize } from "./partTimings";

describe("summarize", () => {
  it("gives count, p50, p95 and max", () => {
    const list = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(summarize(list)).toEqual({ n: 100, p50: 50, p95: 95, max: 100 });
  });
  it("handles one sample", () => {
    expect(summarize([7])).toEqual({ n: 1, p50: 7, p95: 7, max: 7 });
  });
});

describe("createPartTimings", () => {
  it("writes the first sample at once, then one line per window", () => {
    vi.useFakeTimers();
    try {
      let t = 0;
      const lines: Array<Record<string, unknown>> = [];
      const p = createPartTimings((s) => lines.push(s), 60_000, () => t);
      t = 1;
      p.record("stats", 4000);
      expect(lines).toEqual([{ stats: { n: 1, p50: 4000, p95: 4000, max: 4000 } }]);
      t = 10_000;
      p.record("stats", 100);
      p.record("stats", 300);
      p.record("held", 50);
      expect(lines).toHaveLength(1);
      t = 60_001;
      vi.advanceTimersByTime(60_000);
      expect(lines[1]).toEqual({
        stats: { n: 2, p50: 100, p95: 300, max: 300 },
        held: { n: 1, p50: 50, p95: 50, max: 50 },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("times a part until it settles, also when it fails", async () => {
    let t = 0;
    const lines: Array<Record<string, { max: number }>> = [];
    const p = createPartTimings((s) => lines.push(s), 60_000, () => t);
    let fail: (e: Error) => void = () => {};
    const work = p.time("funds", new Promise((_, reject) => (fail = reject)));
    t = 250;
    fail(new Error("rpc"));
    await expect(work).rejects.toThrow("rpc");
    expect(lines[0].funds.max).toBe(250);
  });

  it("never fails the caller when the log line throws", () => {
    const p = createPartTimings(() => {
      throw new Error("log down");
    });
    expect(() => p.record("x", 1)).not.toThrow();
  });
});
