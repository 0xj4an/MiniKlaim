import { describe, expect, it } from "vitest";
import { inBatches } from "@/lib/stats/limit";

describe("inBatches", () => {
  it("keeps the order of the results", async () => {
    const out = await inBatches(2, [
      async () => "a",
      async () => 1,
      async () => ({ ok: true }),
    ] as const);
    expect(out).toEqual(["a", 1, { ok: true }]);
  });

  it("never runs more than max tasks at once", async () => {
    let now = 0;
    let peak = 0;
    const task = (ms: number) => async () => {
      now++;
      peak = Math.max(peak, now);
      await new Promise((r) => setTimeout(r, ms));
      now--;
      return ms;
    };
    const out = await inBatches(4, [5, 1, 3, 2, 4, 1, 2, 3, 1, 5, 2].map(task));
    expect(peak).toBe(4);
    expect(out).toEqual([5, 1, 3, 2, 4, 1, 2, 3, 1, 5, 2]);
  });

  it("rejects when a task rejects", async () => {
    await expect(
      inBatches(2, [async () => 1, async () => Promise.reject(new Error("db down"))]),
    ).rejects.toThrow("db down");
  });
});
