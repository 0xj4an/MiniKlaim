import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { hexes } from "@/lib/db/schema";
import { createSharedCache, type SharedCache } from "@/lib/sharedCache";

/**
 * Caches for the block NFT routes (B106): /api/onchain/hexes/<id> and its
 * /image. Indexers and marketplaces fetch them in bursts (one burst was
 * 547 requests), and each image was a fresh satori render plus
 * a font read, so a burst queued every other request behind it.
 *
 * Held on globalThis because the server bundle can load this module once per
 * route (same reason as lib/map/worldList). Per process.
 */

export type HexRow = { country: string | null; city: string | null };

/**
 * How long a block's row is reused. The city can still change (resolution
 * can be pending at capture), so short; a minute is enough to absorb a burst.
 */
export const HEX_ROW_TTL_MS = 60_000;

/** Bytes of rendered PNGs kept, least recently used dropped first. */
export const ART_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/** Cold renders at once. The rest wait their turn instead of starving the app. */
export const ART_RENDER_CONCURRENCY = 2;

/** A map that keeps at most `maxBytes` of values, dropping the least recently used. */
export function createByteLru(maxBytes: number) {
  const map = new Map<string, Uint8Array>();
  let bytes = 0;
  return {
    get(key: string): Uint8Array | undefined {
      const v = map.get(key);
      if (v) {
        // Map keeps insertion order: re-insert to mark it most recent.
        map.delete(key);
        map.set(key, v);
      }
      return v;
    },
    set(key: string, value: Uint8Array): void {
      if (value.byteLength > maxBytes) return;
      const old = map.get(key);
      if (old) {
        bytes -= old.byteLength;
        map.delete(key);
      }
      map.set(key, value);
      bytes += value.byteLength;
      for (const [k, v] of map) {
        if (bytes <= maxBytes) break;
        map.delete(k);
        bytes -= v.byteLength;
      }
    },
    clear(): void {
      map.clear();
      bytes = 0;
    },
    size: () => map.size,
    bytes: () => bytes,
  };
}

/**
 * Runs at most `limit` tasks at once; later ones wait in order. A finished
 * task hands its slot straight to the next waiter, without freeing it first:
 * freed and taken back, a caller arriving in the microtasks between the two
 * found a free slot and ran beside the waiter, one past the limit.
 */
export function createGate(limit: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (running >= limit) {
        // The slot is already counted for us by whoever wakes us.
        await new Promise<void>((r) => waiting.push(r));
      } else {
        running++;
      }
      try {
        return await task();
      } finally {
        const next = waiting.shift();
        if (next) next();
        else running--;
      }
    },
    active: () => running,
    queued: () => waiting.length,
  };
}

type Holder = {
  rows: SharedCache<HexRow | null>;
  art: ReturnType<typeof createByteLru>;
  inflight: Map<string, Promise<Uint8Array>>;
  gate: ReturnType<typeof createGate>;
};

const KEY = Symbol.for("miniklaim.hexArtCache");
const g = globalThis as unknown as Record<symbol, Holder | undefined>;

function holder(): Holder {
  return (g[KEY] ??= {
    rows: createSharedCache<HexRow | null>(HEX_ROW_TTL_MS),
    art: createByteLru(ART_CACHE_MAX_BYTES),
    inflight: new Map(),
    gate: createGate(ART_RENDER_CONCURRENCY),
  });
}

async function readRow(h3: string): Promise<HexRow | null> {
  const [row] = await db
    .select({ country: hexes.country, city: hexes.city })
    .from(hexes)
    .where(eq(hexes.h3Id, h3))
    .limit(1);
  return row ?? null;
}

/** The block's row, or null for a block never recorded. Reused for HEX_ROW_TTL_MS. */
export function hexRow(h3: string, read: (h3: string) => Promise<HexRow | null> = readRow) {
  return holder().rows.get(h3, () => read(h3));
}

/**
 * The PNG for `key`, rendered at most once at a time per key and at most
 * ART_RENDER_CONCURRENCY keys at once. The key must change whenever the art
 * would (art version, city, country).
 */
export async function hexArt(key: string, render: () => Promise<Uint8Array>): Promise<Uint8Array> {
  const h = holder();
  const hit = h.art.get(key);
  if (hit) return hit;
  const running = h.inflight.get(key);
  if (running) return running;
  const p = h.gate
    .run(render)
    .then((png) => {
      h.art.set(key, png);
      return png;
    })
    .finally(() => h.inflight.delete(key));
  h.inflight.set(key, p);
  return p;
}

/** Tests only. */
export function resetHexArtCache(): void {
  delete g[KEY];
}
