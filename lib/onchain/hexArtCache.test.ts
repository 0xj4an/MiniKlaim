import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

const { createByteLru, createGate, hexArt, hexRow, resetHexArtCache } = await import(
  "@/lib/onchain/hexArtCache"
);

const bytes = (n: number) => new Uint8Array(n);

beforeEach(() => resetHexArtCache());

describe("createByteLru", () => {
  it("drops the least recently used past its byte cap", () => {
    const lru = createByteLru(10);
    lru.set("a", bytes(4));
    lru.set("b", bytes(4));
    lru.get("a"); // a is now the most recent
    lru.set("c", bytes(4));
    expect(lru.get("b")).toBeUndefined();
    expect(lru.get("a")).toBeDefined();
    expect(lru.get("c")).toBeDefined();
    expect(lru.bytes()).toBe(8);
  });

  it("does not keep a value bigger than the whole cap", () => {
    const lru = createByteLru(10);
    lru.set("big", bytes(11));
    expect(lru.size()).toBe(0);
  });
});

describe("createGate", () => {
  it("runs at most `limit` tasks at once and all of them finish", async () => {
    const gate = createGate(2);
    let now = 0;
    let peak = 0;
    const task = async () => {
      peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      return 1;
    };
    const out = await Promise.all(Array.from({ length: 20 }, () => gate.run(task)));
    expect(out).toHaveLength(20);
    expect(peak).toBe(2);
    expect(gate.active()).toBe(0);
  });

  it("frees its slot when a task throws", async () => {
    const gate = createGate(1);
    await expect(gate.run(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await gate.run(async () => 2)).toBe(2);
  });
});

describe("hexArt", () => {
  it("renders a key once, shares an in-flight render, and keeps it", async () => {
    const render = vi.fn(async () => bytes(3));
    const [a, b] = await Promise.all([hexArt("k", render), hexArt("k", render)]);
    expect(a).toBe(b);
    await hexArt("k", render);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("does not cache a failed render", async () => {
    await expect(hexArt("k", async () => Promise.reject(new Error("boom")))).rejects.toThrow();
    expect(await hexArt("k", async () => bytes(2))).toHaveLength(2);
  });
});

describe("hexRow", () => {
  it("reuses a read, including a block that is not recorded", async () => {
    const read = vi.fn(async (h3: string) => (h3 === "known" ? { city: "Lagos", country: "NG" } : null));
    expect(await hexRow("known", read)).toEqual({ city: "Lagos", country: "NG" });
    expect(await hexRow("known", read)).toEqual({ city: "Lagos", country: "NG" });
    expect(await hexRow("nope", read)).toBeNull();
    expect(await hexRow("nope", read)).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
