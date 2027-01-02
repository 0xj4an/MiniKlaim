import { cellToLatLng, cellToParent } from "h3-js";
import { toUnitWorld } from "@/lib/map/mercator";
import { dotBinKeyUnit } from "@/lib/map/runDots";
import { CELL_PICK_BELOW_ZOOM } from "@/lib/map/viewBox";
import type { ClaimedHexRow } from "@/lib/map/claimedView";
import type { WorldOwnerGroup } from "@/lib/map/worldHexes";
import type { WorldThinRes } from "@/lib/map/worldThin";

/**
 * Who owns every block, kept in memory between rebuilds of the world list.
 *
 * The list used to be rebuilt from the whole table every fifteen minutes.
 * 25 Nov 2026, 642,570 blocks: 8 to 11 s of this process's own CPU each
 * time (turning 642k rows into objects, then `cellToParent` on each), in
 * both containers, to learn about the few hundred blocks that had changed.
 * Giving Postgres sixteen times the memory that day changed nothing, which
 * is how it was told apart from a slow disk.
 *
 * A capture or a steal sets `claimed_at`, and nothing deletes a block, so
 * "what changed" is a query on that column. This keeps the answer to "who
 * owns what" and the parent cell of every block (the expensive part,
 * computed once per block instead of once per rebuild), and takes changes
 * a few rows at a time.
 *
 * Compact since Dec 2026 (B111a). At 1.16M blocks the old shape (a Map of
 * Maps, plus six JS arrays per res-7 cell) held about 220 MB on prod and
 * 409 MB in a 1.2M-block bench, and the collector walked all of it: minor
 * GC took 3 to 6 s a minute after a boot. Now every block is a slot, and
 * everything about a slot but its id lives in typed arrays the collector
 * does not walk:
 * - `owner[slot]` / `parent[slot]`: indexes into small interned tables;
 * - `lat[slot]` / `lng[slot]`: its centre, worked out once;
 * - the id -> slot lookup is an open-addressing table over the id's two
 *   32-bit halves, not a Map of 1.2M strings;
 * - Web Mercator positions are worked out when a view needs them, from
 *   lat/lng (a few multiplications), instead of being stored.
 */
export type WorldState = {
  res: WorldThinRes;
  /** Blocks held. */
  size: number;
  /** Block id per slot. */
  h3: string[];
  owner: Uint32Array;
  parent: Uint32Array;
  lat: Float64Array;
  lng: Float64Array;
  /** Interned owners: slot -> owner index -> address. */
  owners: string[];
  ownerIndex: Map<string, number>;
  /** Parent cells at `res`. Index 0 is "": an id h3 could not parse. */
  parents: string[];
  parentIndex: Map<string, number>;
  /**
   * The same parents by a number made from the id's bits (`parentKey`):
   * the common case finds its parent without building a string.
   */
  parentByKey: Map<number, number>;
  /** id -> slot, see `lookup`. */
  table: SlotTable;
  /**
   * Where every block is, filed by its res-7 cell (about 5 km2), so the run
   * map can ask for what is on screen instead of the whole world (P184).
   * A block never moves, only its owner changes.
   */
  spatial: Map<string, SpatialCell>;
  /** The same cells by `parentKey` at SPATIAL_RES. */
  spatialByKey: Map<number, SpatialCell>;
};

export const SPATIAL_RES = 7;

export type SpatialCell = {
  /** The res-7 cell's centre, to skip a whole cell far from the view. */
  lat: number;
  lng: number;
  /** Slots of the blocks in this cell. */
  slots: number[];
};

const START_SLOTS = 1 << 12;

export function createWorldState(res: WorldThinRes): WorldState {
  return {
    res,
    size: 0,
    h3: [],
    owner: new Uint32Array(START_SLOTS),
    parent: new Uint32Array(START_SLOTS),
    lat: new Float64Array(START_SLOTS),
    lng: new Float64Array(START_SLOTS),
    owners: [],
    ownerIndex: new Map(),
    parents: [""],
    parentIndex: new Map([["", 0]]),
    parentByKey: new Map(),
    table: createTable(START_SLOTS * 2),
    spatial: new Map(),
    spatialByKey: new Map(),
  };
}

// ---------------------------------------------------------------------------
// id -> slot. An h3 id is 64 bits written as up to 16 hex digits. It is split
// into two 32-bit halves and hashed into an open-addressing table. An id that
// is not hex (a malformed row) falls back to a small Map.

type SlotTable = {
  hi: Uint32Array;
  lo: Uint32Array;
  /** slot + 1; 0 = empty. */
  slot: Int32Array;
  mask: number;
  used: number;
  odd: Map<string, number>;
};

function createTable(capacity: number): SlotTable {
  let cap = 1;
  while (cap < capacity) cap <<= 1;
  return {
    hi: new Uint32Array(cap),
    lo: new Uint32Array(cap),
    slot: new Int32Array(cap),
    mask: cap - 1,
    used: 0,
    odd: new Map(),
  };
}

const HEX = /^[0-9a-fA-F]{1,16}$/;

/** The id's two halves, or null when it is not an h3-shaped hex string. */
function halves(id: string): [number, number] | null {
  if (!HEX.test(id)) return null;
  const cut = Math.max(0, id.length - 8);
  const hi = cut === 0 ? 0 : parseInt(id.slice(0, cut), 16) >>> 0;
  const lo = parseInt(id.slice(cut), 16) >>> 0;
  return [hi, lo];
}

function hashOf(hi: number, lo: number): number {
  let h = Math.imul(lo ^ Math.imul(hi, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function lookup(t: SlotTable, id: string, k = halves(id)): number {
  if (!k) return t.odd.get(id) ?? -1;
  const [hi, lo] = k;
  let i = hashOf(hi, lo) & t.mask;
  for (;;) {
    const s = t.slot[i];
    if (s === 0) return -1;
    if (t.hi[i] === hi && t.lo[i] === lo) return s - 1;
    i = (i + 1) & t.mask;
  }
}

function placeKey(t: SlotTable, hi: number, lo: number, slot: number): void {
  let i = hashOf(hi, lo) & t.mask;
  while (t.slot[i] !== 0) i = (i + 1) & t.mask;
  t.hi[i] = hi;
  t.lo[i] = lo;
  t.slot[i] = slot + 1;
}

function insert(
  state: WorldState,
  id: string,
  k: [number, number] | null,
  slot: number,
): void {
  if (!k) {
    state.table.odd.set(id, slot);
    return;
  }
  let t = state.table;
  // Keep the table at most 60% full, so probes stay short.
  if ((t.used + 1) * 5 > (t.mask + 1) * 3) {
    const grown = createTable((t.mask + 1) * 2);
    grown.odd = t.odd;
    for (let i = 0; i <= t.mask; i++) {
      if (t.slot[i] !== 0) {
        placeKey(grown, t.hi[i], t.lo[i], t.slot[i] - 1);
        grown.used += 1;
      }
    }
    state.table = grown;
    t = grown;
  }
  placeKey(t, k[0], k[1], slot);
  t.used += 1;
}

/** Slot of a block id, or -1. Exported for tests. */
export function slotOf(state: WorldState, id: string): number {
  return lookup(state.table, id);
}

// ---------------------------------------------------------------------------

function grow(state: WorldState, need: number): void {
  if (need <= state.owner.length) return;
  let cap = state.owner.length;
  while (cap < need) cap *= 2;
  const widen = <T extends Uint32Array | Float64Array>(a: T, make: (n: number) => T): T => {
    const b = make(cap);
    b.set(a);
    return b;
  };
  state.owner = widen(state.owner, (n) => new Uint32Array(n));
  state.parent = widen(state.parent, (n) => new Uint32Array(n));
  state.lat = widen(state.lat, (n) => new Float64Array(n));
  state.lng = widen(state.lng, (n) => new Float64Array(n));
}

function intern(index: Map<string, number>, list: string[], value: string): number {
  let i = index.get(value);
  if (i === undefined) {
    i = list.length;
    list.push(value);
    index.set(value, i);
  }
  return i;
}

/**
 * The parent of a cell at `res` by bit arithmetic on its two halves, or
 * null when the id does not look like a cell of a finer resolution (then
 * h3-js decides). Same answer as `cellToParent` for a valid cell (a test
 * holds them together): the resolution field is set to `res` and every
 * digit past it to 7. `cellToParent` was a third of a whole read's time.
 */
export function fastParent(hi: number, lo: number, res: number): string | null {
  const mode = (hi >>> 27) & 0xf;
  const own = (hi >>> 20) & 0xf;
  if (mode !== 1 || own < res) return null;
  const bits = (15 - res) * 3;
  let h = ((hi & ~(0xf << 20)) | (res << 20)) >>> 0;
  let l = lo >>> 0;
  if (bits >= 32) {
    l = 0xffffffff;
    h = (h | ((1 << (bits - 32)) - 1)) >>> 0;
  } else if (bits > 0) {
    l = (l | ((1 << bits) - 1)) >>> 0;
  }
  return h.toString(16) + l.toString(16).padStart(8, "0");
}

/**
 * `fastParent` as a small integer, without the string. Every parent at
 * `res` has the same mode and resolution fields, and its digits past `res`
 * are all 7s, so what tells two parents apart is the base cell and the
 * digits up to `res`: the 20 low bits of the high half and, at res 6 and 7,
 * the top bits of the low half. That fits in 28 bits, so a Map keyed by it
 * stays on small integers. Null where `fastParent` is, and past res 7.
 */
export function parentKey(hi: number, lo: number, res: number): number | null {
  const mode = (hi >>> 27) & 0xf;
  const own = (hi >>> 20) & 0xf;
  if (mode !== 1 || own < res || res > 7) return null;
  const bits = (15 - res) * 3;
  const top = hi & 0xfffff;
  if (bits >= 32) return top >>> (bits - 32);
  return top * 2 ** (32 - bits) + (lo >>> bits);
}

/** Index of a block's parent at the state's resolution. */
function parentSlot(state: WorldState, h3: string, k: [number, number] | null): number {
  const key = k ? parentKey(k[0], k[1], state.res) : null;
  if (key === null) return intern(state.parentIndex, state.parents, parentOf(h3, state.res, k));
  let i = state.parentByKey.get(key);
  if (i === undefined) {
    i = intern(state.parentIndex, state.parents, parentOf(h3, state.res, k));
    state.parentByKey.set(key, i);
  }
  return i;
}

function parentOf(h3: string, res: number, k: [number, number] | null): string {
  if (k) {
    const fast = fastParent(k[0], k[1], res);
    if (fast !== null) return fast;
  }
  try {
    return cellToParent(h3, res);
  } catch {
    // A malformed id must not take the world list down. It is still listed
    // under its owner; it just never wins a dot on the map.
    return "";
  }
}

/** The res-7 cell a block is filed in, found by number when it can be. */
function spatialCell(h3: string, k: [number, number] | null, map: WorldState): SpatialCell | null {
  const num = k ? parentKey(k[0], k[1], SPATIAL_RES) : null;
  if (num !== null) {
    const known = map.spatialByKey.get(num);
    if (known) return known;
  }
  const key = parentOf(h3, SPATIAL_RES, k);
  if (key === "") return null;
  let cell = map.spatial.get(key);
  if (!cell) {
    const [clat, clng] = cellToLatLng(key);
    cell = { lat: clat, lng: clng, slots: [] };
    map.spatial.set(key, cell);
  }
  if (num !== null) map.spatialByKey.set(num, cell);
  return cell;
}

function fileSpatially(state: WorldState, slot: number, k: [number, number] | null): void {
  const h3 = state.h3[slot];
  const cell = spatialCell(h3, k, state);
  if (!cell) return;
  let lat: number;
  let lng: number;
  try {
    [lat, lng] = cellToLatLng(h3);
  } catch {
    return;
  }
  state.lat[slot] = lat;
  state.lng[slot] = lng;
  cell.slots.push(slot);
}

/** Record these rows. Returns how many changed anything (new, or new owner). */
export function applyRows(
  state: WorldState,
  rows: readonly Pick<ClaimedHexRow, "h3" | "owner">[],
): number {
  let changed = 0;
  // Rows come in table order, where one run's blocks sit together: the same
  // owner is usually the one before, which skips hashing the address again.
  let lastAddress: string | null = null;
  let lastOwner = 0;
  for (const row of rows) {
    if (row.owner !== lastAddress) {
      lastOwner = intern(state.ownerIndex, state.owners, row.owner);
      lastAddress = row.owner;
    }
    const owner = lastOwner;
    const k = halves(row.h3);
    const known = lookup(state.table, row.h3, k);
    if (known >= 0) {
      // Known block: no h3 maths, just its owner.
      if (state.owner[known] === owner) continue;
      state.owner[known] = owner;
      changed += 1;
      continue;
    }
    const slot = state.size;
    grow(state, slot + 1);
    state.h3.push(row.h3);
    state.owner[slot] = owner;
    const parent = parentSlot(state, row.h3, k);
    state.parent[slot] = parent;
    insert(state, row.h3, k, slot);
    state.size += 1;
    if (parent !== 0) fileSpatially(state, slot, k);
    changed += 1;
  }
  return changed;
}

/**
 * Marks which slots a whole read of the table has seen, so the read can be
 * applied to the state in place (only new blocks and new owners cost
 * anything) and still notice a block the table no longer has.
 */
export type FullReadMark = { seen: Uint8Array; count: number };

export function startFullRead(state: WorldState): FullReadMark {
  return { seen: new Uint8Array(Math.max(state.size, 1)), count: 0 };
}

/** `applyRows` for a whole read: also marks every row's slot as seen. */
export function applyFullReadRows(
  state: WorldState,
  mark: FullReadMark,
  rows: readonly Pick<ClaimedHexRow, "h3" | "owner">[],
): number {
  const changed = applyRows(state, rows);
  for (const row of rows) {
    const slot = lookup(state.table, row.h3);
    if (slot < 0) continue;
    if (slot >= mark.seen.length) {
      const wider = new Uint8Array(Math.max(slot + 1, mark.seen.length * 2));
      wider.set(mark.seen);
      mark.seen = wider;
    }
    if (mark.seen[slot] === 0) {
      mark.seen[slot] = 1;
      mark.count += 1;
    }
  }
  return changed;
}

/** True when the read saw every block held, so nothing left the table. */
export function fullReadSawAll(state: WorldState, mark: FullReadMark): boolean {
  return mark.count === state.size;
}

export type WorldView = {
  groups: Map<string, WorldOwnerGroup>;
  /** One real block per parent cell, sorted by id: see `createThinner`. */
  finest: ClaimedHexRow[];
};

/** Blocks walked before the process is handed back. */
const BREATHE_EVERY = 20_000;

/**
 * Every block grouped by owner, and each cell's winner, in one walk.
 *
 * The winner rule is `createThinner`'s, and a test holds the two to the
 * same answer: highest rank, then lowest id.
 *
 * Mirrored by hand in lib/map/worldPackWorker.mjs (WORLD_PACK_WORKER):
 * change both, and keep worldPackWorker.test.ts byte-identical.
 */
export async function viewOf(
  state: WorldState,
  rank: (owner: string) => number,
  breathe: () => Promise<void>,
): Promise<WorldView> {
  const groupOf: (WorldOwnerGroup | undefined)[] = new Array(state.owners.length);
  const ownerRank = new Float64Array(state.owners.length).fill(NaN);
  const bestSlot = new Int32Array(state.parents.length).fill(-1);
  const bestRank = new Float64Array(state.parents.length);
  const groups = new Map<string, WorldOwnerGroup>();
  // Sized at the start: the tables above are, and only worldScan, which
  // is single-flight, adds blocks.
  const size = state.size;
  for (let slot = 0; slot < size; slot++) {
    const o = state.owner[slot];
    let g = groupOf[o];
    if (!g) {
      const owner = state.owners[o];
      g = { owner, ownerUsername: null, h3: [] };
      groupOf[o] = g;
      groups.set(owner, g);
    }
    const h3 = state.h3[slot];
    g.h3.push(h3);
    const p = state.parent[slot];
    if (p !== 0) {
      let score = ownerRank[o];
      if (Number.isNaN(score)) {
        score = rank(state.owners[o]);
        ownerRank[o] = score;
      }
      const b = bestSlot[p];
      if (b < 0 || score > bestRank[p] || (score === bestRank[p] && h3 < state.h3[b])) {
        bestSlot[p] = slot;
        bestRank[p] = score;
      }
    }
    if ((slot + 1) % BREATHE_EVERY === 0) await breathe();
  }
  const finest: ClaimedHexRow[] = [];
  for (let p = 1; p < bestSlot.length; p++) {
    const b = bestSlot[p];
    if (b >= 0) {
      finest.push({ h3: state.h3[b], owner: state.owners[state.owner[b]], ownerUsername: null });
    }
  }
  finest.sort((a, b) => (a.h3 < b.h3 ? -1 : a.h3 > b.h3 ? 1 : 0));
  return { groups, finest };
}

export type Box = { west: number; south: number; east: number; north: number };

export type BoxQuery = Box & {
  /** Thin to one block per dot at this zoom, or null for every block. */
  dotZoom: number | null;
  rank: (owner: string) => number;
  /** Most blocks returned without thinning. */
  limit: number;
};

/** A res-7 cell reaches this far from its centre, with room to spare. */
const SPATIAL_REACH_DEG = 0.03;

/** Longitude ranges the box covers, split where it crosses 180. */
export function lngRanges(west: number, east: number): Array<[number, number]> {
  if (!(east > west) || east - west >= 360) return [[-180, 180]];
  const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
  const w = wrap(west);
  const e = wrap(east);
  return w <= e ? [[w, e]] : [[w, 180], [-180, e]];
}

function inRanges(lng: number, ranges: Array<[number, number]>, pad: number): boolean {
  for (const [w, e] of ranges) if (lng >= w - pad && lng <= e + pad) return true;
  return false;
}

/**
 * The blocks inside a box, with their current owner. Arithmetic only: the
 * positions were worked out when each block was filed.
 *
 * With `dotZoom` it keeps one block per dot, cut with the same bins the
 * phone uses (`dotBinKey`), preferring the higher rank, then the lower id.
 */
export function blocksInBox(
  state: WorldState,
  q: BoxQuery,
): { rows: Array<{ h3: string; owner: string }>; scanned: number; truncated: boolean } {
  const south = Math.max(-90, Math.min(q.south, q.north));
  const north = Math.min(90, Math.max(q.south, q.north));
  const ranges = lngRanges(q.west, q.east);
  const midLat = (south + north) / 2;
  const cos = Math.max(0.2, Math.abs(Math.cos((midLat * Math.PI) / 180)));
  const padLng = SPATIAL_REACH_DEG / cos;
  const rows: Array<{ h3: string; owner: string }> = [];
  const best = new Map<number, { slot: number; rank: number }>();
  const ranks = new Map<number, number>();
  let scanned = 0;
  let truncated = false;
  const rankOf = (o: number) => {
    let score = ranks.get(o);
    if (score === undefined) {
      score = q.rank(state.owners[o]);
      ranks.set(o, score);
    }
    return score;
  };
  const offer = (slot: number, score: number) => {
    const unit = toUnitWorld([state.lng[slot], state.lat[slot]]);
    const key = dotBinKeyUnit(unit.x, unit.y, q.dotZoom as number);
    const prev = best.get(key);
    if (prev && (score < prev.rank || (score === prev.rank && state.h3[slot] >= state.h3[prev.slot]))) {
      return;
    }
    best.set(key, { slot, rank: score });
  };
  // Below CELL_PICK_BELOW_ZOOM a dot is bigger than a res-7 cell, so each
  // cell offers one candidate before the dots are cut. The run map asks the
  // thinned world list for those zooms instead (a view of the world here is
  // a walk of every block); this keeps the route safe if asked.
  // The dots can differ from the phone's thinning only along cell edges.
  const pickPerCell = q.dotZoom !== null && q.dotZoom < CELL_PICK_BELOW_ZOOM;
  for (const cell of state.spatial.values()) {
    if (cell.lat < south - SPATIAL_REACH_DEG || cell.lat > north + SPATIAL_REACH_DEG) continue;
    if (!inRanges(cell.lng, ranges, padLng)) continue;
    if (pickPerCell) {
      let pick = -1;
      let pickRank = -Infinity;
      for (const slot of cell.slots) {
        const lat = state.lat[slot];
        if (lat < south || lat > north || !inRanges(state.lng[slot], ranges, 0)) continue;
        scanned += 1;
        const score = rankOf(state.owner[slot]);
        if (score > pickRank || (score === pickRank && state.h3[slot] < state.h3[pick])) {
          pick = slot;
          pickRank = score;
        }
      }
      if (pick >= 0) offer(pick, pickRank);
      continue;
    }
    for (const slot of cell.slots) {
      const lat = state.lat[slot];
      if (lat < south || lat > north || !inRanges(state.lng[slot], ranges, 0)) continue;
      scanned += 1;
      if (q.dotZoom === null) {
        if (rows.length >= q.limit) {
          truncated = true;
          continue;
        }
        rows.push({ h3: state.h3[slot], owner: state.owners[state.owner[slot]] });
        continue;
      }
      offer(slot, rankOf(state.owner[slot]));
    }
  }
  if (q.dotZoom !== null) {
    for (const b of best.values()) {
      rows.push({ h3: state.h3[b.slot], owner: state.owners[state.owner[b.slot]] });
    }
  }
  return { rows, scanned, truncated };
}

/** Bytes held by the typed arrays and tables, for the load line. */
export function typedBytes(state: WorldState): number {
  const t = state.table;
  return (
    state.owner.byteLength +
    state.parent.byteLength +
    state.lat.byteLength +
    state.lng.byteLength +
    t.hi.byteLength +
    t.lo.byteLength +
    t.slot.byteLength
  );
}
