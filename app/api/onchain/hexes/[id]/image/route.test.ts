import { latLngToCell } from "h3-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbReads = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => dbReads() }) }),
    }),
  },
}));

let rendering = 0;
let peak = 0;
const renders = vi.fn();
vi.mock("next/og", () => ({
  ImageResponse: class {
    async arrayBuffer() {
      renders();
      peak = Math.max(peak, ++rendering);
      await new Promise((r) => setTimeout(r, 2));
      rendering--;
      return new Uint8Array([137, 80, 78, 71]).buffer;
    }
  },
}));
vi.mock("@/lib/onchain/blockArt", () => ({
  BLOCK_ART_SIZE: { width: 512, height: 512 },
  HEX_ART_VERSION: 2,
  blockArtCard: () => null,
  blockArtFonts: async () => [],
}));

const { GET } = await import("./route");
const { GET: META } = await import("../route");
const { resetHexArtCache, ART_RENDER_CONCURRENCY } = await import("@/lib/onchain/hexArtCache");
const { h3ToTokenId } = await import("@/lib/onchain/hexes");

const call = (route: typeof GET, h3: string) =>
  route(new Request("http://x"), { params: Promise.resolve({ id: h3ToTokenId(h3).toString() }) });

const cells = Array.from({ length: 60 }, (_, i) => latLngToCell(6.5 + i * 0.001, 3.4, 12));

beforeEach(() => {
  resetHexArtCache();
  dbReads.mockReset().mockResolvedValue([{ city: "Lagos", country: "Nigeria" }]);
  renders.mockReset();
  rendering = 0;
  peak = 0;
});

describe("block image route", () => {
  it("renders a block once and serves the copy after", async () => {
    const a = await call(GET, cells[0]);
    const b = await call(GET, cells[0]);
    expect(a.status).toBe(200);
    expect(b.headers.get("content-type")).toBe("image/png");
    expect(b.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(renders).toHaveBeenCalledTimes(1);
    expect(dbReads).toHaveBeenCalledTimes(1);
  });

  it("a burst of distinct blocks all answer 200 with at most the cap rendering at once", async () => {
    const res = await Promise.all(cells.map((h3) => call(GET, h3)));
    expect(res.every((r) => r.status === 200)).toBe(true);
    expect(renders).toHaveBeenCalledTimes(cells.length);
    expect(peak).toBe(ART_RENDER_CONCURRENCY);
  });

  it("renders again once the city is known, with the short cache before", async () => {
    dbReads.mockResolvedValue([{ city: null, country: null }]);
    const before = await call(GET, cells[1]);
    expect(before.headers.get("cache-control")).toBe("public, max-age=3600");
    resetHexArtCache(); // the row cache expires after its TTL in production
    dbReads.mockResolvedValue([{ city: "Lagos", country: "Nigeria" }]);
    await call(GET, cells[1]);
    expect(renders).toHaveBeenCalledTimes(2);
  });

  it("is a 404 for a block never recorded", async () => {
    dbReads.mockResolvedValue([]);
    expect((await call(GET, cells[2])).status).toBe(404);
  });
});

describe("block metadata route", () => {
  it("shares the row read with the image and points at the versioned image", async () => {
    const meta = await call(META, cells[3]);
    const body = await meta.json();
    expect(body.image).toMatch(/\/image\?v=2$/);
    await call(GET, cells[3]);
    expect(dbReads).toHaveBeenCalledTimes(1);
  });
});
