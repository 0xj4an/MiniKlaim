import { afterEach, describe, expect, it } from "vitest";
import { blame, busySection, noteGc, resetStallSource } from "./stallSource";

describe("stall source", () => {
  afterEach(() => resetStallSource());

  it("names the sections that overlapped a stall, once each, in start order", async () => {
    let t = 0;
    const now = () => t;
    t = 100;
    await busySection("worldList:read", () => {
      t = 900;
    }, now);
    t = 950;
    await busySection("analytics:warm", () => {
      t = 1_000;
    }, now);
    t = 1_100;
    await busySection("worldList:read", () => {
      t = 1_200;
    }, now);
    expect(blame(800, 1_150).during).toEqual(["worldList:read", "analytics:warm"]);
    expect(blame(2_000, 3_000).during).toEqual([]);
  });

  it("counts a section still running", async () => {
    let release!: () => void;
    const running = busySection("worldList:view", () => new Promise<void>((r) => (release = r)));
    const now = performance.now();
    expect(blame(now - 10, now + 10).during).toEqual(["worldList:view"]);
    release();
    await running;
  });

  it("adds up only the GC time inside the stall", () => {
    noteGc(100, 50); // 100..150, inside
    noteGc(190, 40); // 190..230, 10 ms inside
    noteGc(500, 20); // outside
    expect(blame(90, 200).gcMs).toBe(60);
  });

  it("closes a section whose work throws", async () => {
    await expect(
      busySection("boom", () => {
        throw new Error("x");
      }),
    ).rejects.toThrow("x");
    const now = performance.now();
    expect(blame(now + 1, now + 2).during).toEqual([]);
  });
});
