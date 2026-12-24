import { describe, expect, it } from "vitest";
import { summarizeMinute, timed } from "@/lib/loadProbe";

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
      loopP99Ms: 40,
      loopMaxMs: 120,
    });
  });

  it("gives zeros for a minute with no probe", () => {
    const line = summarizeMinute([], { p99: Number.NaN, max: 0 });
    expect(line.probes).toBe(0);
    expect(line.poolMaxMs).toBe(0);
    expect(line.waitMaxMs).toBe(0);
    expect(line.loopP99Ms).toBe(0);
  });
});

describe("timed", () => {
  it("measures a query that fails instead of throwing", async () => {
    let t = 0;
    const ms = await timed(
      async () => {
        t += 7;
        throw new Error("down");
      },
      () => t,
    );
    expect(ms).toBe(7);
  });
});
