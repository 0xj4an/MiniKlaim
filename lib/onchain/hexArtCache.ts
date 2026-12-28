import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { hexArt as hexArtTable, hexes } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { HEX_ART_VERSION } from "@/lib/onchain/blockArt";
import { createSharedCache, type SharedCache } from "@/lib/sharedCache";

const log = createLogger("onchain:hexArt");

/**
 * Caches for the block NFT routes (B106): /api/onchain/hexes/<id> and its
 * /image. Indexers and marketplaces fetch them in bursts (one burst was
 * 547 requests), and each image was a fresh satori render plus
 * a font read, so a burst queued every other request behind it.
 *
 * Cold images (B106b) of blocks that exist as an NFT (the indexer case) are
 * also kept in the hex_art table once the block has its city, so a deploy or
 * a restart reads them back instead of rendering every one again. A block
 * without its city stays in memory only, and the table is capped at
 * HEX_ART_MAX_ROWS, oldest first out, so it cannot grow into a copy of
 * hexes. A block with no token is neither rendered nor read again for a
 * minute (B106d), and its metadata is a 404 too. Metadata JSON is kept in
 * memory like the cards. A cold fetch's database reads go through a small
 * gate, so a burst of new ids holds a few connections, not all of them.
 * Renders queue in the caller's render (the image route renders in a worker
 * thread with its own short queue, lib/onchain/artRenderPool, B106e).
 *
 * Held on globalThis because the server bundle can load this module once per
 * route (same reason as lib/map/worldList). Per process.
 */

export type HexRow = {
  country: string | null;
  city: string | null;
  /** The block exists as an ERC-721 token (hexes.token_at is set). */
  token: boolean;
};

/**
 * How long a block's row is reused. The city can still change (resolution
 * can be pending at capture), so short; a minute is enough to absorb a burst.
 */
export const HEX_ROW_TTL_MS = 60_000;

/**
 * How long a block that is recorded but has no ERC-721 token yet is
 * remembered as such (B106d). Both routes then answer 404 without the
 * database. On 12-24/25, 1,146 of the 2,525 blocks indexers asked about had
 * no token: `tokenURI` reverts for them, and the ids come from the
 * HexesRecorded events. Short, because the player can mint it at any moment
 * (often through the other container) and the indexer then fetches the
 * metadata right after the Transfer (Reviewer on 794): a just-minted block
 * answers within about a minute.
 */
export const NO_TOKEN_TTL_MS = 60_000;

/** How long a block never recorded is remembered. Nothing makes it appear soon. */
export const UNKNOWN_TTL_MS = 10 * 60_000;

/** Why a block has no NFT to show. */
export type Missing = "noToken" | "unknown";

/** Blocks remembered as having no token, at most. */
export const NO_TOKEN_MAX = 100_000;

/** Bytes of metadata JSON kept, least recently used dropped first. */
export const META_CACHE_MAX_BYTES = 8 * 1024 * 1024;

/** Bytes of rendered PNGs kept, least recently used dropped first. */
export const ART_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/**
 * Rows kept in hex_art, newest first. About 28.6 KB a card, so about 0.6 GB
 * at the cap. Prod held about 307k tokens on 2026-12-24 and mints about 96k
 * a month, so the cap holds roughly the last week of mints, the ones
 * indexers fetch after a deploy.
 */
export const HEX_ART_MAX_ROWS = 20_000;

/** Stored writes per process between two prunes of hex_art. */
export const HEX_ART_PRUNE_EVERY = 200;

/**
 * Cold database reads at once (the block's row and its stored card). Below
 * the pool of 10, so a burst of new ids leaves connections for the rest.
 */
export const ART_DB_CONCURRENCY = 4;

/** A map that keeps at most `maxBytes` of values, dropping the least recently used. */
export function createByteLru<V extends { byteLength: number } = Uint8Array>(
  maxBytes: number,
) {
  const map = new Map<string, V>();
  let bytes = 0;
  return {
    get(key: string): V | undefined {
      const v = map.get(key);
      if (v) {
        // Map keeps insertion order: re-insert to mark it most recent.
        map.delete(key);
        map.set(key, v);
      }
      return v;
    },
    set(key: string, value: V): void {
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

/** A rendered card and the place it shows. */
export type ArtEntry = {
  png: Uint8Array;
  city: string | null;
  country: string | null;
  byteLength: number;
};

/** Metadata JSON of one block, as sent. */
export type MetaEntry = { body: string; byteLength: number };

type Holder = {
  rows: SharedCache<HexRow | null>;
  /** Block -> why it has no NFT, and until when that is assumed (ms epoch). */
  absent: Map<string, { until: number; kind: Missing }>;
  meta: ReturnType<typeof createByteLru<MetaEntry>>;
  art: ReturnType<typeof createByteLru<ArtEntry>>;
  inflight: Map<string, Promise<ArtEntry | null>>;
  dbGate: ReturnType<typeof createGate>;
  /** Stored writes so far, to space out the prunes. */
  saves: number;
  /** What happened to each fresh render, since the last summary line. */
  stats: StoreStats;
  /** The same counts since the process started. */
  totals: StoreStats;
  /** When the last summary line was written (ms epoch, 0 = never). */
  loggedAt: number;
  /** A summary line already due at the end of the current window. */
  flush: ReturnType<typeof setTimeout> | null;
};

/** Why a fresh render was or was not kept in hex_art. */
export type StoreStats = {
  stored: number;
  noToken: number;
  noCity: number;
  writeFailed: number;
  pruneFailed: number;
  lastError: string | null;
  /** One block of the last skip, so a check can look it up. */
  lastSkipped: string | null;
};

const emptyStats = (): StoreStats => ({
  stored: 0,
  noToken: 0,
  noCity: 0,
  writeFailed: 0,
  pruneFailed: 0,
  lastError: null,
  lastSkipped: null,
});

/**
 * At most one summary line per process per this long, whatever the traffic:
 * a burst of 200 new ids writes one line, not 200.
 */
export const ART_STORE_LOG_EVERY_MS = 60_000;

const KEY = Symbol.for("miniklaim.hexArtCache");
const g = globalThis as unknown as Record<symbol, Holder | undefined>;

function holder(): Holder {
  return (g[KEY] ??= {
    rows: createSharedCache<HexRow | null>(HEX_ROW_TTL_MS),
    absent: new Map(),
    meta: createByteLru<MetaEntry>(META_CACHE_MAX_BYTES),
    art: createByteLru<ArtEntry>(ART_CACHE_MAX_BYTES),
    inflight: new Map(),
    dbGate: createGate(ART_DB_CONCURRENCY),
    saves: 0,
    stats: emptyStats(),
    totals: emptyStats(),
    loggedAt: 0,
    flush: null,
  });
}

async function readRow(h3: string): Promise<HexRow | null> {
  const [row] = await db
    .select({
      country: hexes.country,
      city: hexes.city,
      tokenAt: hexes.tokenAt,
    })
    .from(hexes)
    .where(eq(hexes.h3Id, h3))
    .limit(1);
  return row
    ? { country: row.country, city: row.city, token: row.tokenAt !== null }
    : null;
}

/** The block's row, or null for a block never recorded. Reused for HEX_ROW_TTL_MS. */
export function hexRow(
  h3: string,
  read: (h3: string) => Promise<HexRow | null> = readRow,
) {
  return holder().rows.get(h3, () => read(h3));
}

function isAbsent(h: Holder, h3: string, now = Date.now()): boolean {
  const kept = h.absent.get(h3);
  if (kept === undefined) return false;
  if (kept.until > now) return true;
  h.absent.delete(h3);
  return false;
}

function markAbsent(h: Holder, h3: string, kind: Missing, now = Date.now()): void {
  h.absent.set(h3, {
    until: now + (kind === "noToken" ? NO_TOKEN_TTL_MS : UNKNOWN_TTL_MS),
    kind,
  });
  // The next ask after this runs out reads the database, not a row cached
  // up to a minute ago: a mint in between is then seen at once.
  h.rows.clear(h3);
  if (h.absent.size <= NO_TOKEN_MAX) return;
  for (const [k, kept] of h.absent) if (kept.until <= now) h.absent.delete(k);
  // Still full of live entries: drop the oldest (Map keeps insertion order).
  for (const k of h.absent.keys()) {
    if (h.absent.size <= NO_TOKEN_MAX) break;
    h.absent.delete(k);
  }
}

/**
 * Why the last ask for this block found no NFT: "noToken" (recorded, not
 * minted yet) or "unknown" (never recorded). Read right after a null from
 * nftRow or blockArtPng, for the 404's cache header.
 */
export function missingKind(h3: string): Missing {
  return holder().absent.get(h3)?.kind ?? "unknown";
}

/**
 * The row of a block that exists as an ERC-721 token, or null for a block
 * with no token (remembered NO_TOKEN_TTL_MS) or never recorded (remembered
 * UNKNOWN_TTL_MS), so a repeat ask does not reach the database. The read
 * goes through the same database gate as the image's.
 */
export async function nftRow(
  h3: string,
  read: (h3: string) => Promise<HexRow | null> = readRow,
): Promise<HexRow | null> {
  const h = holder();
  if (isAbsent(h, h3)) return null;
  const row = await h.dbGate.run(() => hexRow(h3, read));
  if (!row || !row.token) {
    markAbsent(h, h3, row ? "noToken" : "unknown");
    return null;
  }
  return row;
}

const metaKey = (h3: string) => `${h3}|${HEX_ART_VERSION}`;

/**
 * The kept metadata JSON of a block that has its city, if any: answered
 * without the database at all.
 */
export function keptMeta(h3: string): MetaEntry | undefined {
  return holder().meta.get(metaKey(h3));
}

/**
 * The kept card of a block that has its city, if any: answered from memory,
 * without the database or a render (B106f serves it before the global limit).
 */
export function keptArt(h3: string): ArtEntry | undefined {
  const mem = holder().art.get(`${h3}|${HEX_ART_VERSION}`);
  return mem?.city ? mem : undefined;
}

/**
 * The metadata JSON of a block, built once and kept in memory once the block
 * has its city (it never changes after that, as for the image). Before the
 * city it is built each time from the minute-long row cache.
 */
export function blockMeta(h3: string, row: HexRow, build: () => string): MetaEntry {
  const h = holder();
  const key = metaKey(h3);
  const kept = h.meta.get(key);
  if (kept) return kept;
  const body = build();
  const entry = { body, byteLength: Buffer.byteLength(body) };
  if (row.city !== null) h.meta.set(key, entry);
  return entry;
}

/** The stored card for this block, version and place, if any. */
async function readStored(
  h3: string,
  version: number,
  place: HexRow,
): Promise<Uint8Array | null> {
  const [row] = await db
    .select({ png: hexArtTable.png })
    .from(hexArtTable)
    .where(
      and(
        eq(hexArtTable.h3Id, h3),
        eq(hexArtTable.version, version),
        place.city === null
          ? isNull(hexArtTable.city)
          : eq(hexArtTable.city, place.city),
        place.country === null
          ? isNull(hexArtTable.country)
          : eq(hexArtTable.country, place.country),
      ),
    )
    .limit(1);
  return row ? new Uint8Array(row.png) : null;
}

async function saveStored(
  h3: string,
  version: number,
  place: HexRow,
  png: Uint8Array,
): Promise<void> {
  await db
    .insert(hexArtTable)
    .values({
      h3Id: h3,
      version,
      city: place.city,
      country: place.country,
      png,
    })
    .onConflictDoUpdate({
      target: [hexArtTable.h3Id, hexArtTable.version],
      set: {
        city: place.city,
        country: place.country,
        png,
        createdAt: new Date(),
      },
    });
}

/** Drops all but the newest `max` stored cards. */
export async function pruneStored(max: number): Promise<void> {
  await db.execute(sql`
    delete from hex_art
    where created_at <= (
      select created_at from hex_art
      order by created_at desc
      offset ${max} limit 1
    )
  `);
}

export type ArtDeps = {
  readRow: (h3: string) => Promise<HexRow | null>;
  readStored: (
    h3: string,
    version: number,
    place: HexRow,
  ) => Promise<Uint8Array | null>;
  saveStored: (
    h3: string,
    version: number,
    place: HexRow,
    png: Uint8Array,
  ) => Promise<void>;
  pruneStored: (max: number) => Promise<void>;
  version: number;
};

const defaultDeps: ArtDeps = {
  readRow,
  readStored,
  saveStored,
  pruneStored,
  version: HEX_ART_VERSION,
};

/**
 * The card for a block, or null for a block never recorded or with no
 * ERC-721 token (B106d: not rendered at all, remembered as nftRow does). In order: memory
 * (no database at all once the block has its city, the card never changes
 * after that), then the hex_art table, then a render that is stored for the
 * next process. Only a block with its city is stored: before the city the
 * card is the provisional one and is rendered again once it is known.
 */
export async function blockArtPng(
  h3: string,
  render: (place: HexRow) => Promise<Uint8Array>,
  deps: ArtDeps = defaultDeps,
): Promise<ArtEntry | null> {
  const h = holder();
  if (isAbsent(h, h3)) return null;
  const key = `${h3}|${deps.version}`;
  const mem = h.art.get(key);
  if (mem?.city) return mem;
  const running = h.inflight.get(key);
  if (running) return running;

  const p = (async (): Promise<ArtEntry | null> => {
    const read = await h.dbGate.run(async () => {
      const place = await hexRow(h3, deps.readRow);
      const stored =
        place &&
        storable(place) &&
        !(mem && mem.city === place.city && mem.country === place.country)
          ? await deps.readStored(h3, deps.version, place)
          : null;
      return { place, stored };
    });
    const { place } = read;
    if (!place || !place.token) {
      // No token: nothing for an indexer to show, so no render (B106d).
      if (place) count(h, "noToken", { lastSkipped: h3 });
      markAbsent(h, h3, place ? "noToken" : "unknown");
      return null;
    }
    if (mem && mem.city === place.city && mem.country === place.country)
      return mem;
    let png = read.stored;
    if (!png) {
      png = await render(place);
      if (storable(place)) save(h, h3, place, png, deps);
      else count(h, "noCity", { lastSkipped: h3 });
    }
    const entry: ArtEntry = {
      png,
      city: place.city,
      country: place.country,
      byteLength: png.byteLength,
    };
    h.art.set(key, entry);
    return entry;
  })().finally(() => {
    if (h.inflight.get(key) === p) h.inflight.delete(key);
  });
  h.inflight.set(key, p);
  return p;
}

function storable(place: HexRow): boolean {
  return place.token && place.city !== null;
}

const errorText = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 200);

type Counted = "stored" | "noToken" | "noCity" | "writeFailed" | "pruneFailed";

function count(
  h: Holder,
  what: Counted,
  last: Partial<Pick<StoreStats, "lastError" | "lastSkipped">> = {},
): void {
  for (const st of [h.stats, h.totals]) {
    st[what]++;
    Object.assign(st, last);
  }
  note(h);
}

/**
 * Writes the counts since the last line, at most once per
 * ART_STORE_LOG_EVERY_MS (B106c: production showed renders and almost no
 * rows, and nothing in the logs said why). The first event writes at once;
 * later ones are summed into one line at the end of the window. Warn level,
 * the lowest one production prints.
 */
function note(h: Holder, now = Date.now()): void {
  const wait = h.loggedAt + ART_STORE_LOG_EVERY_MS - now;
  if (h.loggedAt === 0 || wait <= 0) {
    if (h.flush) clearTimeout(h.flush);
    h.flush = null;
    h.loggedAt = now;
    log.warn("hex art store", { ...h.stats });
    h.stats = emptyStats();
    return;
  }
  if (h.flush) return;
  h.flush = setTimeout(() => {
    h.flush = null;
    note(h);
  }, wait);
  h.flush.unref?.();
}

/** Counts since the process started. Tests and checks only. */
export function hexArtStoreStats(): StoreStats {
  return { ...holder().totals };
}

/**
 * Best effort: a failed write only means the next process renders it again.
 * Every HEX_ART_PRUNE_EVERY writes the table is cut back to HEX_ART_MAX_ROWS.
 */
function save(
  h: Holder,
  h3: string,
  place: HexRow,
  png: Uint8Array,
  deps: ArtDeps,
): void {
  deps.saveStored(h3, deps.version, place, png).then(
    () => {
      h.saves++;
      count(h, "stored");
      if (h.saves % HEX_ART_PRUNE_EVERY !== 0) return;
      return deps
        .pruneStored(HEX_ART_MAX_ROWS)
        .catch((e) =>
          count(h, "pruneFailed", { lastError: `prune: ${errorText(e)}` }),
        );
    },
    (e) =>
      count(h, "writeFailed", {
        lastError: `write: ${errorText(e)}`,
        lastSkipped: h3,
      }),
  );
}

/** Tests only. */
export function resetHexArtCache(): void {
  const h = g[KEY];
  if (h?.flush) clearTimeout(h.flush);
  delete g[KEY];
}
