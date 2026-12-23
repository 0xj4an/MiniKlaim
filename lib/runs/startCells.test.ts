import { describe, expect, it } from "vitest";
import { addSample, BUFFER_MAX, pickStartCells, SAMPLE_EVERY_MS } from "./startCells";

const c = (ms: number, accuracyM = 120, h3 = "8c66d6a0d3a1dff") => ({ h3, accuracyM, ms });

describe("addSample", () => {
  it("keeps one sample per interval", () => {
    let b = addSample([], c(0));
    b = addSample(b, c(SAMPLE_EVERY_MS - 1));
    b = addSample(b, c(SAMPLE_EVERY_MS));
    expect(b.map((x) => x.ms)).toEqual([0, SAMPLE_EVERY_MS]);
  });
  it("halves past the cap and keeps the first and the newest", () => {
    let b: ReturnType<typeof addSample> = [];
    for (let i = 0; i <= BUFFER_MAX; i++) b = addSample(b, c(i * SAMPLE_EVERY_MS));
    expect(b.length).toBeLessThanOrEqual(BUFFER_MAX / 2 + 1);
    expect(b[0].ms).toBe(0);
    expect(b[b.length - 1].ms).toBe(BUFFER_MAX * SAMPLE_EVERY_MS);
  });
});

describe("pickStartCells", () => {
  it("returns short buffers as they are", () => {
    const b = [c(0), c(2000), c(4000)];
    expect(pickStartCells(b)).toEqual(b);
  });
  it("keeps the span ends and the first good fix, in order, within the cap", () => {
    const b = Array.from({ length: 90 }, (_, i) => c(i * 2000, i === 37 ? 20 : 150));
    const out = pickStartCells(b);
    expect(out).toHaveLength(20);
    expect(out[0].ms).toBe(0);
    expect(out[out.length - 1].ms).toBe(89 * 2000);
    expect(out.some((x) => x.accuracyM === 20)).toBe(true);
    expect(out.map((x) => x.ms)).toEqual([...out.map((x) => x.ms)].sort((a, z) => a - z));
  });
});
