import { describe, expect, it } from "vitest";
import { MIN_POOLED_COHORT, poolRetention, type CohortDay } from "@/lib/stats/retentionPool";

function days(n: number, start = "2026-11-01", fill: Partial<CohortDay> = {}): CohortDay[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { day: d.toISOString().slice(0, 10), size: 10, r1: 1, r7: 0, r30: 0, ...fill };
  });
}

describe("poolRetention", () => {
  it("pools returned over size across the last seven cohort days", () => {
    const c = days(10);
    c[9] = { ...c[9], size: 40, r1: 20 };
    const out = poolRetention(c, "2026-12-31");
    // Days 3..9: six days of 10 (1 back each) plus one of 40 (20 back).
    expect(out[9].d1).toBeCloseTo((6 + 20) / (60 + 40));
  });

  it("leaves a point empty until its pooled cohort is big enough", () => {
    const out = poolRetention(days(5, "2026-11-01", { size: 5 }), "2026-12-31");
    expect(MIN_POOLED_COHORT).toBeGreaterThan(25);
    expect(out[4].d1).toBeNull();
  });

  it("leaves a rate empty until day N after the cohort has fully passed", () => {
    const c = days(10, "2026-12-01");
    const out = poolRetention(c, "2026-12-10");
    // 12-08 + 1 = 12-09, already over on 12-10.
    expect(out[7].d1).not.toBeNull();
    // 12-09 + 1 = 12-10 is today: not known yet.
    expect(out[8].d1).toBeNull();
    expect(out[2].d7).toBeNull();
    expect(out[9].d30).toBeNull();
  });
});
