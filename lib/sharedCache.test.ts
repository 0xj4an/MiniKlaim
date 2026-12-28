import { describe, expect, it, vi } from "vitest";
import { createSharedCache } from "@/lib/sharedCache";

describe("createSharedCache", () => {
  it("loads once and serves the copy inside the TTL", async () => {
    const cache = createSharedCache<number>(60_000);
    const load = vi.fn(async () => 1);
    expect(await cache.get("k", load)).toBe(1);
    expect(await cache.get("k", load)).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  // Without this, a cold cache under traffic runs the expensive query once
  // per request instead of once.
  it("gives concurrent callers one shared load", async () => {
    const cache = createSharedCache<string>(60_000);
    let release: (v: string) => void = () => {};
    const load = vi.fn(() => new Promise<string>((r) => (release = r)));
    const a = cache.get("k", load);
    const b = cache.get("k", load);
    release("done");
    expect(await a).toBe("done");
    expect(await b).toBe("done");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps keys apart", async () => {
    const cache = createSharedCache<string>(60_000);
    expect(await cache.get("a", async () => "A")).toBe("A");
    expect(await cache.get("b", async () => "B")).toBe("B");
    expect(cache.size()).toBe(2);
  });

  it("reloads once the TTL has passed", async () => {
    vi.useFakeTimers();
    try {
      const cache = createSharedCache<number>(1_000);
      let n = 0;
      const load = async () => ++n;
      expect(await cache.get("k", load)).toBe(1);
      vi.advanceTimersByTime(1_001);
      expect(await cache.get("k", load)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // A rejected load must not pin every later caller to the same error.
  it("lets the next caller retry after a failure", async () => {
    const cache = createSharedCache<string>(60_000);
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce("ok");
    await expect(cache.get("k", load)).rejects.toThrow("boom");
    expect(await cache.get("k", load)).toBe("ok");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("drops expired entries now and then, so per-player keys do not pile up", async () => {
    vi.useFakeTimers();
    try {
      const cache = createSharedCache<number>(1_000);
      for (let i = 0; i < 200; i++) await cache.get(`old${i}`, async () => i);
      vi.advanceTimersByTime(1_000);
      for (let i = 0; i < 56; i++) await cache.get(`new${i}`, async () => i);
      // The 256th entry swept the 200 expired ones.
      expect(cache.size()).toBe(56);
    } finally {
      vi.useRealTimers();
    }
  });

  // QA on 684: a read in flight when a run finished wrote its older figures
  // back after the clear, and they stayed another minute.
  it("does not keep a load that started before clear(key)", async () => {
    const cache = createSharedCache<string>(60_000);
    let release: (v: string) => void = () => {};
    const old = cache.get("k", () => new Promise<string>((r) => (release = r)));
    cache.clear("k");
    const fresh = cache.get("k", async () => "new");
    release("old");
    expect(await old).toBe("old");
    expect(await fresh).toBe("new");
    expect(await cache.get("k", async () => "again")).toBe("new");
  });

  it("does not keep a load that started before clear()", async () => {
    const cache = createSharedCache<string>(60_000);
    let release: (v: string) => void = () => {};
    const old = cache.get("k", () => new Promise<string>((r) => (release = r)));
    cache.clear();
    release("old");
    await old;
    expect(await cache.get("k", async () => "new")).toBe("new");
  });

  it("an older load ending does not drop a newer load in flight", async () => {
    const cache = createSharedCache<string>(60_000);
    let releaseOld: (v: string) => void = () => {};
    let releaseNew: (v: string) => void = () => {};
    const old = cache.get("k", () => new Promise<string>((r) => (releaseOld = r)));
    cache.clear("k");
    const fresh = cache.get("k", () => new Promise<string>((r) => (releaseNew = r)));
    releaseOld("old");
    await old;
    const load = vi.fn(async () => "third");
    const joined = cache.get("k", load);
    releaseNew("new");
    expect(await fresh).toBe("new");
    expect(await joined).toBe("new");
    expect(load).not.toHaveBeenCalled();
  });

  describe("serveStaleWhileRevalidating", () => {
    const deferred = () => {
      let resolve!: (v: number) => void;
      let reject!: (e: Error) => void;
      const promise = new Promise<number>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    it("serves the expired value at once while one slow rebuild runs", async () => {
      vi.useFakeTimers();
      try {
        const cache = createSharedCache<number>(1_000, { serveStaleWhileRevalidating: true });
        expect(await cache.get("k", async () => 1)).toBe(1);
        vi.advanceTimersByTime(1_001);
        const slow = deferred();
        const load = vi.fn(() => slow.promise);
        expect(await cache.get("k", load)).toBe(1);
        expect(await cache.get("k", load)).toBe(1);
        expect(load).toHaveBeenCalledTimes(1);
        slow.resolve(2);
        await slow.promise;
        expect(await cache.get("k", load)).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("waits for the rebuild when canServeStale refuses the old value", async () => {
      vi.useFakeTimers();
      try {
        const seen: number[] = [];
        const cache = createSharedCache<number>(1_000, {
          serveStaleWhileRevalidating: true,
          canServeStale: (_v, ageMs) => {
            seen.push(ageMs);
            return ageMs < 5_000;
          },
        });
        expect(await cache.get("k", async () => 1)).toBe(1);
        vi.advanceTimersByTime(6_000);
        const slow = deferred();
        const answer = cache.get("k", () => slow.promise);
        let settled = false;
        void answer.then(() => (settled = true));
        await Promise.resolve();
        expect(settled).toBe(false);
        slow.resolve(2);
        expect(await answer).toBe(2);
        expect(seen).toEqual([6_000]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("a failed background rebuild is not unhandled and the next caller retries", async () => {
      vi.useFakeTimers();
      try {
        const cache = createSharedCache<number>(1_000, { serveStaleWhileRevalidating: true });
        expect(await cache.get("k", async () => 1)).toBe(1);
        vi.advanceTimersByTime(1_001);
        const bad = deferred();
        expect(await cache.get("k", () => bad.promise)).toBe(1);
        bad.reject(new Error("db down"));
        await bad.promise.catch(() => {});
        expect(await cache.get("k", async () => 3)).toBe(1);
        await Promise.resolve();
        expect(await cache.get("k", async () => 4)).toBe(3);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("sweep (QA on 783)", () => {
    const fill = async (cache: ReturnType<typeof createSharedCache<number>>) => {
      // 256 builds trigger one sweep.
      for (let i = 0; i < 256; i++) await cache.get(`k${i}`, async () => i);
    };

    it("drops expired entries without a stale window", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const cache = createSharedCache<number>(60_000);
        await cache.get("old", async () => 1);
        vi.setSystemTime(Date.now() + 2 * 60_000);
        await fill(cache);
        expect(cache.size()).toBe(256);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps copies that may still be served stale", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const cache = createSharedCache<number>(60_000, {
          serveStaleWhileRevalidating: true,
          keepStaleMs: 60 * 60_000,
        });
        await cache.get("old", async () => 1);
        vi.setSystemTime(Date.now() + 30 * 60_000);
        await fill(cache);
        expect(cache.size()).toBe(257);
        // Still answered from the copy, rebuilt behind.
        const load = vi.fn(async () => 2);
        expect(await cache.get("old", load)).toBe(1);
        expect(load).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
