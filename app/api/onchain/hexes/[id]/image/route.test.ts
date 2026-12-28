import { latLngToCell } from "h3-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbReads = vi.fn();
const stored = new Map<string, Uint8Array>();
const saves = vi.fn();
vi.mock("@/lib/db", async () => {
  const { getTableName } = await import("drizzle-orm");
  return {
    db: {
      select: () => ({
        from: (t: Parameters<typeof getTableName>[0]) => ({
          where: () => ({
            limit: async () =>
              getTableName(t) === "hex_art"
                ? [...stored.values()].slice(0, 1).map((png) => ({ png }))
                : dbReads(),
          }),
        }),
      }),
      insert: () => ({
        values: (v: { h3Id: string; png: Uint8Array }) => ({
          onConflictDoUpdate: async () => {
            saves(v.h3Id);
          },
        }),
      }),
    },
  };
});

let rendering = 0;
let peak = 0;
const renders = vi.fn();
let busy = false;
let broken = false;
vi.mock("@/lib/onchain/blockArtRender", async () => {
  const { RenderBusyError } = await import("@/lib/onchain/artRenderPool");
  return {
    renderBlockArt: async () => {
      if (busy) throw new RenderBusyError();
      if (broken) throw new Error("worker exited");
      renders();
      peak = Math.max(peak, ++rendering);
      await new Promise((r) => setTimeout(r, 2));
      rendering--;
      return new Uint8Array([137, 80, 78, 71]);
    },
  };
});
vi.mock("@/lib/onchain/blockArt", () => ({
  BLOCK_ART_SIZE: { width: 512, height: 512 },
  HEX_ART_VERSION: 2,
  blockArtCard: () => null,
  blockArtFonts: async () => [],
}));

const { GET, FAILED_RETRY_AFTER_S } = await import("./route");
const { GET: META } = await import("../route");
const { resetHexArtCache } = await import("@/lib/onchain/hexArtCache");
const {
  resetNftRateLimit,
  NFT_BURST,
  NFT_IMAGE_BURST,
  NFT_GLOBAL_BURST,
  NFT_GLOBAL_IMAGE_BURST,
} = await import(
  "@/lib/onchain/nftRateLimit"
);
const { h3ToTokenId } = await import("@/lib/onchain/hexes");

const call = (route: typeof GET, h3: string, ip = "203.0.113.7", own = false) =>
  route(
    new Request("http://x", {
      headers: { "x-forwarded-for": ip, ...(own ? { "sec-fetch-site": "same-origin" } : {}) },
    }),
    {
    params: Promise.resolve({ id: h3ToTokenId(h3).toString() }),
    },
  );

const cells = Array.from({ length: 60 }, (_, i) =>
  latLngToCell(6.5 + i * 0.001, 3.4, 12),
);

beforeEach(() => {
  resetHexArtCache();
  resetNftRateLimit();
  dbReads
    .mockReset()
    .mockResolvedValue([
      { city: "Lagos", country: "Nigeria", tokenAt: new Date() },
    ]);
  renders.mockReset();
  saves.mockReset();
  stored.clear();
  rendering = 0;
  peak = 0;
  busy = false;
  broken = false;
});

describe("block image route", () => {
  it("renders a block once and serves the copy after", async () => {
    const a = await call(GET, cells[0]);
    const b = await call(GET, cells[0]);
    expect(a.status).toBe(200);
    expect(b.headers.get("content-type")).toBe("image/png");
    expect(b.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(renders).toHaveBeenCalledTimes(1);
    expect(dbReads).toHaveBeenCalledTimes(1);
  });

  it("cold cards from rotating addresses stop at the global limit with Retry-After (B106f)", async () => {
    // One caller each, as an indexer that rotates addresses: the per-IP
    // limit never trips, the global one does.
    const res = await Promise.all(cells.map((h3, i) => call(GET, h3, `198.51.100.${i}`)));
    const ok = res.filter((r) => r.status === 200);
    const refused = res.filter((r) => r.status === 429);
    expect(ok).toHaveLength(NFT_GLOBAL_IMAGE_BURST);
    expect(refused).toHaveLength(cells.length - NFT_GLOBAL_IMAGE_BURST);
    expect(Number(refused[0].headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(refused[0].headers.get("cache-control")).toBe("no-store");
    expect(renders).toHaveBeenCalledTimes(NFT_GLOBAL_IMAGE_BURST);
  });

  it("a kept card answers from memory even past the global limit (B106f)", async () => {
    const first = await call(GET, cells[50], "198.51.100.200");
    expect(first.status).toBe(200);
    await Promise.all(cells.slice(0, 20).map((h3, i) => call(GET, h3, `198.51.100.${i}`)));
    const again = await call(GET, cells[50], "198.51.100.201");
    expect(again.status).toBe(200);
    expect(again.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(renders).toHaveBeenCalledTimes(NFT_GLOBAL_IMAGE_BURST);
  });

  it("our own pages take from their own bucket while indexers are refused (B106f)", async () => {
    await Promise.all(cells.slice(0, 30).map((h3, i) => call(GET, h3, `198.51.100.${i}`)));
    expect((await call(GET, cells[40], "198.51.100.99")).status).toBe(429);
    const own = await call(GET, cells[41], "203.0.113.50", true);
    expect(own.status).toBe(200);
  });

  it("metadata reads from rotating addresses stop at the global limit, kept JSON still answers (B106f)", async () => {
    const warm = await call(META, cells[55], "198.51.100.210");
    expect(warm.status).toBe(200);
    const res = await Promise.all(
      cells.slice(0, 50).map((h3, i) => call(META, h3, `198.51.100.${i}`)),
    );
    expect(res.filter((r) => r.status === 429).length).toBeGreaterThan(0);
    expect(res.filter((r) => r.status === 200).length).toBeLessThanOrEqual(NFT_GLOBAL_BURST);
    expect((await call(META, cells[55], "198.51.100.211")).status).toBe(200);
  });

  it("a full render queue answers 503 with Retry-After, and a later ask renders (B106e)", async () => {
    busy = true;
    const res = await call(GET, cells[2]);
    expect(res.status).toBe(503);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(res.headers.get("cache-control")).toBe("no-store");
    busy = false;
    const again = await call(GET, cells[2]);
    expect(again.status).toBe(200);
    expect(renders).toHaveBeenCalledTimes(1);
  });

  it("a failed render answers 503 no-store with Retry-After, is not cached, and a later ask renders (B112)", async () => {
    broken = true;
    const res = await call(GET, cells[3]);
    expect(res.status).toBe(503);
    expect(Number(res.headers.get("retry-after"))).toBe(FAILED_RETRY_AFTER_S);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(saves).not.toHaveBeenCalled();
    broken = false;
    const again = await call(GET, cells[3]);
    expect(again.status).toBe(200);
    expect(again.headers.get("content-type")).toBe("image/png");
  });

  it("renders again once the city is known, with the short cache before", async () => {
    dbReads.mockResolvedValue([
      { city: null, country: null, tokenAt: new Date() },
    ]);
    const before = await call(GET, cells[1]);
    expect(before.headers.get("cache-control")).toBe("public, max-age=3600");
    resetHexArtCache(); // the row cache expires after its TTL in production
    dbReads.mockResolvedValue([
      { city: "Lagos", country: "Nigeria", tokenAt: new Date() },
    ]);
    await call(GET, cells[1]);
    expect(renders).toHaveBeenCalledTimes(2);
  });

  it("stores a card with a city and a restart serves it without rendering", async () => {
    await call(GET, cells[4]);
    await Promise.resolve();
    expect(saves).toHaveBeenCalledWith(cells[4]);
    stored.set(cells[4], new Uint8Array([137, 80, 78, 71, 1]));
    resetHexArtCache(); // a new process
    const res = await call(GET, cells[4]);
    expect(new Uint8Array(await res.arrayBuffer())).toHaveLength(5);
    expect(renders).toHaveBeenCalledTimes(1);
  });

  it("is a 404 for a block never recorded, kept an hour", async () => {
    dbReads.mockResolvedValue([]);
    const res = await call(GET, cells[2]);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
  });

  it("a block with no token is a 404 kept a minute, not rendered, and asked again skips the database", async () => {
    dbReads.mockResolvedValue([{ city: "Lagos", country: "Nigeria", tokenAt: null }]);
    const a = await call(GET, cells[5]);
    const b = await call(META, cells[5]);
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    expect(a.headers.get("cache-control")).toBe("public, max-age=60");
    expect(b.headers.get("cache-control")).toBe("public, max-age=60");
    expect(renders).not.toHaveBeenCalled();
    expect(dbReads).toHaveBeenCalledTimes(1);
  });

  it("a block minted after a 404 answers 200 on both routes within about a minute (Reviewer on 794)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); // the render mock waits on a real timer
    try {
      dbReads.mockResolvedValue([{ city: "Lagos", country: "Nigeria", tokenAt: null }]);
      expect((await call(META, cells[7])).status).toBe(404);
      dbReads.mockResolvedValue([{ city: "Lagos", country: "Nigeria", tokenAt: new Date() }]);
      vi.advanceTimersByTime(30_000);
      expect((await call(META, cells[7])).status).toBe(404);
      vi.advanceTimersByTime(31_000);
      expect((await call(META, cells[7])).status).toBe(200);
      expect((await call(GET, cells[7])).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("per-IP limit (B106d)", () => {
  it("answers 429 with Retry-After past the burst, per caller, on both routes", async () => {
    const res: Response[] = [];
    // At most NFT_IMAGE_BURST images, so only the shared limit is hit.
    for (let i = 0; i < NFT_BURST; i++) {
      res.push(await call(i % 3 ? META : GET, cells[10 + i]));
    }
    expect(res.every((r) => r.status === 200)).toBe(true);
    const over = await call(META, cells[30]);
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(over.headers.get("cache-control")).toBe("no-store");
    // Another caller is not affected.
    expect((await call(META, cells[30], "203.0.113.8")).status).toBe(200);
  });

  it("counts the address Caddy wrote, not one the caller put first", async () => {
    for (let i = 0; i < NFT_BURST; i++) {
      await call(META, cells[i], `10.0.0.${i}, 203.0.113.9`);
    }
    expect((await call(META, cells[40], "10.9.9.9, 203.0.113.9")).status).toBe(429);
  });
});

describe("image limit per IP (B106e)", () => {
  it("answers 429 on the image past its own burst while metadata still answers", async () => {
    for (let i = 0; i < NFT_IMAGE_BURST; i++) {
      expect((await call(GET, cells[20 + i])).status).toBe(200);
    }
    const over = await call(GET, cells[30]);
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect((await call(META, cells[30])).status).toBe(200);
    expect((await call(GET, cells[30], "203.0.113.8")).status).toBe(200);
  });
});

describe("block metadata route", () => {
  it("shares the row read with the image and points at the versioned image", async () => {
    const meta = await call(META, cells[3]);
    const body = await meta.json();
    expect(body.image).toMatch(/\/image\?v=2$/);
    expect(meta.headers.get("content-type")).toBe("application/json");
    expect(meta.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    await call(GET, cells[3]);
    expect(dbReads).toHaveBeenCalledTimes(1);
  });

  it("serves the same JSON from memory after the row cache expires", async () => {
    vi.useFakeTimers();
    try {
      const first = await (await call(META, cells[6])).text();
      vi.advanceTimersByTime(2 * 60_000);
      const again = await (await call(META, cells[6])).text();
      expect(again).toBe(first);
      expect(dbReads).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
