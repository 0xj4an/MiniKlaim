import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

const {
  HEX_ART_MAX_ROWS,
  HEX_ART_PRUNE_EVERY,
  blockArtPng,
  createByteLru,
  createGate,
  hexArtStoreStats,
  hexRow,
  nftRow,
  blockMeta,
  NO_TOKEN_TTL_MS,
  UNKNOWN_TTL_MS,
  missingKind,
  resetHexArtCache,
} = await import("@/lib/onchain/hexArtCache");
type Deps = import("@/lib/onchain/hexArtCache").ArtDeps;
type Place = import("@/lib/onchain/hexArtCache").HexRow;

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
    const out = await Promise.all(
      Array.from({ length: 20 }, () => gate.run(task)),
    );
    expect(out).toHaveLength(20);
    expect(peak).toBe(2);
    expect(gate.active()).toBe(0);
  });

  it("hands a freed slot straight to the next waiter, so no later caller slips in", async () => {
    const gate = createGate(1);
    let now = 0;
    let peak = 0;
    const tracked = (wait: Promise<void>) => async () => {
      peak = Math.max(peak, ++now);
      await wait;
      now--;
    };
    let finishA!: () => void;
    const a = gate.run(tracked(new Promise<void>((r) => (finishA = r))));
    const b = gate.run(tracked(Promise.resolve()));
    finishA();
    // Probe every microtask while the slot moves from A to B: a caller that
    // arrives then must queue behind B, never run beside it.
    const late: Promise<void>[] = [];
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
      if (gate.queued() === 0 && late.length === 0)
        late.push(gate.run(tracked(Promise.resolve())));
    }
    await Promise.all([a, b, ...late]);
    expect(late).toHaveLength(1);
    expect(peak).toBe(1);
    expect(gate.active()).toBe(0);
  });

  it("frees its slot when a task throws", async () => {
    const gate = createGate(1);
    await expect(
      gate.run(async () => Promise.reject(new Error("x"))),
    ).rejects.toThrow("x");
    expect(await gate.run(async () => 2)).toBe(2);
  });
});

/** Fake store and row source, counting what was read and written. */
function fakeDeps(
  place: Place | null,
  stored: Map<string, Uint8Array> = new Map(),
) {
  const calls = {
    rows: 0,
    storeReads: 0,
    saves: [] as string[],
    prunes: [] as number[],
  };
  const deps: Deps = {
    version: 2,
    readRow: async () => {
      calls.rows++;
      return place;
    },
    readStored: async (h3, v, p) => {
      calls.storeReads++;
      return stored.get(`${h3}|${v}|${p.city}|${p.country}`) ?? null;
    },
    saveStored: async (h3, v, p, png) => {
      calls.saves.push(h3);
      stored.set(`${h3}|${v}|${p.city}|${p.country}`, png);
    },
    pruneStored: async (max) => {
      calls.prunes.push(max);
    },
  };
  return { deps, calls, stored };
}

const LAGOS = { city: "Lagos", country: "Nigeria", token: true };

describe("blockArtPng", () => {
  it("renders once, stores it, and serves memory after without the database", async () => {
    const { deps, calls } = fakeDeps(LAGOS);
    const render = vi.fn(async () => bytes(3));
    const [a, b] = await Promise.all([
      blockArtPng("h", render, deps),
      blockArtPng("h", render, deps),
    ]);
    expect(a).toBe(b);
    expect((await blockArtPng("h", render, deps))?.png).toHaveLength(3);
    expect(render).toHaveBeenCalledTimes(1);
    expect(calls.rows).toBe(1);
    expect(calls.storeReads).toBe(1);
    await Promise.resolve();
    expect(calls.saves).toEqual(["h"]);
  });

  it("a new process reads the stored card instead of rendering (a deploy starts warm)", async () => {
    const first = fakeDeps(LAGOS);
    await blockArtPng("h", async () => bytes(5), first.deps);
    await Promise.resolve();
    resetHexArtCache(); // the next process
    const second = fakeDeps(LAGOS, first.stored);
    const render = vi.fn(async () => bytes(9));
    expect((await blockArtPng("h", render, second.deps))?.png).toHaveLength(5);
    expect(render).not.toHaveBeenCalled();
  });

  it("does not store a card without a city, and renders again once the city is known", async () => {
    const pending = fakeDeps({ city: null, country: null, token: true });
    const render = vi.fn(async () => bytes(2));
    expect((await blockArtPng("h", render, pending.deps))?.city).toBeNull();
    expect(pending.calls.saves).toEqual([]);
    expect(pending.calls.storeReads).toBe(0);
    resetHexArtCache(); // the row cache expires after its TTL in production
    const known = fakeDeps(LAGOS);
    expect((await blockArtPng("h", render, known.deps))?.city).toBe("Lagos");
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("a block with no token is not rendered, and a repeat ask skips the database (B106d)", async () => {
    const { deps, calls } = fakeDeps({ ...LAGOS, token: false });
    const render = vi.fn(async () => bytes(2));
    expect(await blockArtPng("h", render, deps)).toBeNull();
    expect(await blockArtPng("h", render, deps)).toBeNull();
    await Promise.resolve();
    expect(render).not.toHaveBeenCalled();
    expect(calls.rows).toBe(1);
    expect(calls.storeReads).toBe(0);
    expect(calls.saves).toEqual([]);
  });

  it("cuts the table back to HEX_ART_MAX_ROWS every HEX_ART_PRUNE_EVERY writes", async () => {
    const { deps, calls } = fakeDeps(LAGOS);
    for (let i = 0; i < HEX_ART_PRUNE_EVERY * 2 + 1; i++) {
      await blockArtPng(`h${i}`, async () => bytes(1), deps);
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.saves).toHaveLength(HEX_ART_PRUNE_EVERY * 2 + 1);
    expect(calls.prunes).toEqual([HEX_ART_MAX_ROWS, HEX_ART_MAX_ROWS]);
  });

  it("a failed prune is only logged", async () => {
    const { deps, calls } = fakeDeps(LAGOS);
    deps.pruneStored = async () => Promise.reject(new Error("db down"));
    for (let i = 0; i < HEX_ART_PRUNE_EVERY; i++) {
      await blockArtPng(`h${i}`, async () => bytes(1), deps);
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.saves).toHaveLength(HEX_ART_PRUNE_EVERY);
  });

  it("counts why each fresh render was or was not stored (B106c)", async () => {
    // Release's check on 12-24: settled blocks (minted_at) with a city but no
    // ERC-721 token (token_at null) rendered and left no row, and nothing in
    // the logs said why.
    const settled = fakeDeps({ ...LAGOS, token: false });
    await blockArtPng("settled", async () => bytes(1), settled.deps);
    const pending = fakeDeps({ city: null, country: null, token: true });
    await blockArtPng("pending", async () => bytes(1), pending.deps);
    const minted = fakeDeps(LAGOS);
    await blockArtPng("minted", async () => bytes(1), minted.deps);
    const broken = fakeDeps(LAGOS);
    broken.deps.saveStored = async () => Promise.reject(new Error("db down"));
    await blockArtPng("broken", async () => bytes(1), broken.deps);
    await new Promise((r) => setTimeout(r, 0));
    expect(hexArtStoreStats()).toEqual({
      stored: 1,
      noToken: 1, // skipped, not rendered (B106d)
      noCity: 1,
      writeFailed: 1,
      pruneFailed: 0,
      lastError: "write: db down",
      lastSkipped: "broken",
    });
    expect(settled.calls.saves).toEqual([]);
    expect(minted.calls.saves).toEqual(["minted"]);
  });

  it("a stored card for another place is not served", async () => {
    const old = new Map([["h|2|Ikeja|Nigeria", bytes(7)]]);
    const { deps } = fakeDeps(LAGOS, old);
    expect(
      (await blockArtPng("h", async () => bytes(4), deps))?.png,
    ).toHaveLength(4);
  });

  it("is null for a block never recorded, and a failed render is not kept", async () => {
    expect(
      await blockArtPng("nope", async () => bytes(1), fakeDeps(null).deps),
    ).toBeNull();
    const { deps } = fakeDeps(LAGOS);
    await expect(
      blockArtPng("h", async () => Promise.reject(new Error("boom")), deps),
    ).rejects.toThrow();
    expect(
      (await blockArtPng("h", async () => bytes(2), deps))?.png,
    ).toHaveLength(2);
  });

  it("a failed store write still answers with the card", async () => {
    const { deps } = fakeDeps(LAGOS);
    deps.saveStored = async () => Promise.reject(new Error("db down"));
    expect(
      (await blockArtPng("h", async () => bytes(2), deps))?.png,
    ).toHaveLength(2);
  });
});

describe("hexRow", () => {
  it("reuses a read, including a block that is not recorded", async () => {
    const read = vi.fn(async (h3: string) =>
      h3 === "known" ? { city: "Lagos", country: "NG", token: true } : null,
    );
    expect(await hexRow("known", read)).toEqual({
      city: "Lagos",
      country: "NG",
      token: true,
    });
    expect(await hexRow("known", read)).toEqual({
      city: "Lagos",
      country: "NG",
      token: true,
    });
    expect(await hexRow("nope", read)).toBeNull();
    expect(await hexRow("nope", read)).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("nftRow", () => {
  it("remembers a block never recorded for UNKNOWN_TTL_MS, and one with no token for a minute", async () => {
    vi.useFakeTimers();
    try {
      const read = vi.fn(async (h3: string) =>
        h3 === "minted"
          ? { city: "Lagos", country: "NG", token: true }
          : h3 === "recorded"
            ? { city: "Lagos", country: "NG", token: false }
            : null,
      );
      expect(await nftRow("minted", read)).toEqual({ city: "Lagos", country: "NG", token: true });
      expect(await nftRow("recorded", read)).toBeNull();
      expect(missingKind("recorded")).toBe("noToken");
      expect(await nftRow("nope", read)).toBeNull();
      expect(missingKind("nope")).toBe("unknown");
      vi.advanceTimersByTime(30_000);
      expect(await nftRow("recorded", read)).toBeNull();
      expect(await nftRow("nope", read)).toBeNull();
      expect(read).toHaveBeenCalledTimes(3);
      // Past the minute: the block with no token is read again; the unknown one is not.
      vi.advanceTimersByTime(NO_TOKEN_TTL_MS);
      expect(await nftRow("recorded", read)).toBeNull();
      expect(await nftRow("nope", read)).toBeNull();
      expect(read).toHaveBeenCalledTimes(4);
      vi.advanceTimersByTime(UNKNOWN_TTL_MS);
      expect(await nftRow("nope", read)).toBeNull();
      expect(read).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a block minted meanwhile answers within NO_TOKEN_TTL_MS, also through the minute-long row cache", async () => {
    vi.useFakeTimers();
    try {
      let token = false;
      const read = vi.fn(async () => ({ city: "Lagos", country: "NG", token }));
      // The row is read, cached, and the block is marked absent at the same ask.
      expect(await nftRow("h", read)).toBeNull();
      token = true; // minted, possibly in the other container
      vi.advanceTimersByTime(NO_TOKEN_TTL_MS);
      expect(await nftRow("h", read)).toEqual({ city: "Lagos", country: "NG", token: true });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("blockMeta", () => {
  it("builds once for a block with its city, every time before it", () => {
    const build = vi.fn(() => "{}");
    blockMeta("a", { city: "Lagos", country: "NG", token: true }, build);
    blockMeta("a", { city: "Lagos", country: "NG", token: true }, build);
    expect(build).toHaveBeenCalledTimes(1);
    blockMeta("b", { city: null, country: null, token: true }, build);
    blockMeta("b", { city: null, country: null, token: true }, build);
    expect(build).toHaveBeenCalledTimes(3);
  });
});
