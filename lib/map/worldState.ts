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
 * Blocks are filed under their parent cell at the finest resolution the
 * world map thins to, so picking each cell's winner is a walk with no
 * maths in it.
 */
export type WorldState = {
  res: WorldThinRes;
  /** parent cell -> block -> owner. "" holds ids h3 could not parse. */
  cells: Map<string, Map<string, string>>;
  size: number;
  /** One string per owner instead of one per row (~40 bytes x 640k). */
  owners: Map<string, string>;
  /**
   * Where every block is, filed by its res-7 cell (about 5 km2), so the run
   * map can ask for what is on screen instead of the whole world (P184).
   * Positions are worked out once per block, when it is first seen: a
   * block never moves, only its owner changes, and that lives in `cells`.
   */
  spatial: Map<string, SpatialCell>;
};

export const SPATIAL_RES = 7;

export type SpatialCell = {
  /** The block's parent at `state.res`, the key into `cells`. */
  parent: string;
  /** The res-7 cell's centre, to skip a whole cell far from the view. */
  lat: number;
  lng: number;
  h3: string[];
  lats: number[];
  lngs: number[];
  /** Web Mercator position as a share of the world, for cutting dots. */
  xs: number[];
  ys: number[];
};

export function createWorldState(res: WorldThinRes): WorldState {
  return { res, cells: new Map(), size: 0, owners: new Map(), spatial: new Map() };
}

function fileSpatially(state: WorldState, h3: string, parent: string): void {
  let key: string;
  let lat: number;
  let lng: number;
  try {
    key = cellToParent(h3, SPATIAL_RES);
    [lat, lng] = cellToLatLng(h3);
  } catch {
    return;
  }
  let cell = state.spatial.get(key);
  if (!cell) {
    const [clat, clng] = cellToLatLng(key);
    cell = { parent, lat: clat, lng: clng, h3: [], lats: [], lngs: [], xs: [], ys: [] };
    state.spatial.set(key, cell);
  }
  const unit = toUnitWorld([lng, lat]);
  cell.h3.push(h3);
  cell.lats.push(lat);
  cell.lngs.push(lng);
  cell.xs.push(unit.x);
  cell.ys.push(unit.y);
}

function parentOf(h3: string, res: WorldThinRes): string {
  try {
    return cellToParent(h3, res);
  } catch {
    // A malformed id must not take the world list down. It is still listed
    // under its owner; it just never wins a dot on the map.
    return "";
  }
}

/** Record these rows. Returns how many changed anything (new, or new owner). */
export function applyRows(
  state: WorldState,
  rows: readonly Pick<ClaimedHexRow, "h3" | "owner">[],
): number {
  let changed = 0;
  for (const row of rows) {
    let owner = state.owners.get(row.owner);
    if (owner === undefined) {
      owner = row.owner;
      state.owners.set(owner, owner);
    }
    const parent = parentOf(row.h3, state.res);
    let blocks = state.cells.get(parent);
    if (!blocks) {
      blocks = new Map();
      state.cells.set(parent, blocks);
    }
    const prev = blocks.get(row.h3);
    if (prev === owner) continue;
    if (prev === undefined) {
      state.size += 1;
      if (parent !== "") fileSpatially(state, row.h3, parent);
    }
    blocks.set(row.h3, owner);
    changed += 1;
  }
  return changed;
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
 */
export async function viewOf(
  state: WorldState,
  rank: (owner: string) => number,
  breathe: () => Promise<void>,
): Promise<WorldView> {
  const groups = new Map<string, WorldOwnerGroup>();
  const ranks = new Map<string, number>();
  const finest: ClaimedHexRow[] = [];
  let walked = 0;
  for (const [parent, blocks] of state.cells) {
    let bestH3: string | null = null;
    let bestOwner = "";
    let bestRank = -Infinity;
    for (const [h3, owner] of blocks) {
      let g = groups.get(owner);
      if (!g) {
        g = { owner, ownerUsername: null, h3: [] };
        groups.set(owner, g);
      }
      g.h3.push(h3);
      if (parent === "") continue;
      let score = ranks.get(owner);
      if (score === undefined) {
        score = rank(owner);
        ranks.set(owner, score);
      }
      if (
        score > bestRank ||
        (score === bestRank && bestH3 !== null && h3 < bestH3)
      ) {
        bestH3 = h3;
        bestOwner = owner;
        bestRank = score;
      }
    }
    if (bestH3 !== null) {
      finest.push({ h3: bestH3, owner: bestOwner, ownerUsername: null });
    }
    walked += blocks.size;
    if (walked >= BREATHE_EVERY) {
      walked = 0;
      await breathe();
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
  const best = new Map<number, { h3: string; owner: string; rank: number }>();
  const ranks = new Map<string, number>();
  let scanned = 0;
  let truncated = false;
  const rankOf = (owner: string) => {
    let score = ranks.get(owner);
    if (score === undefined) {
      score = q.rank(owner);
      ranks.set(owner, score);
    }
    return score;
  };
  const offer = (h3: string, owner: string, ux: number, uy: number, score: number) => {
    const key = dotBinKeyUnit(ux, uy, q.dotZoom as number);
    const prev = best.get(key);
    if (prev && (score < prev.rank || (score === prev.rank && h3 >= prev.h3))) return;
    best.set(key, { h3, owner, rank: score });
  };
  // Below CELL_PICK_BELOW_ZOOM a dot is bigger than a res-7 cell, so each
  // cell offers one candidate before the dots are cut. The run map asks the
  // thinned world list for those zooms instead (a view of the world here is
  // a walk of all 640k blocks, ~120 ms); this keeps the route safe if asked.
  // The dots can differ from the phone's thinning only along cell edges.
  const pickPerCell = q.dotZoom !== null && q.dotZoom < CELL_PICK_BELOW_ZOOM;
  for (const cell of state.spatial.values()) {
    if (cell.lat < south - SPATIAL_REACH_DEG || cell.lat > north + SPATIAL_REACH_DEG) continue;
    if (!inRanges(cell.lng, ranges, padLng)) continue;
    const owners = state.cells.get(cell.parent);
    if (!owners) continue;
    if (pickPerCell) {
      let pick = -1;
      let pickOwner = "";
      let pickRank = -Infinity;
      for (let i = 0; i < cell.h3.length; i++) {
        const lat = cell.lats[i];
        if (lat < south || lat > north || !inRanges(cell.lngs[i], ranges, 0)) continue;
        const owner = owners.get(cell.h3[i]);
        if (owner === undefined) continue;
        scanned += 1;
        const score = rankOf(owner);
        if (score > pickRank || (score === pickRank && cell.h3[i] < cell.h3[pick])) {
          pick = i;
          pickOwner = owner;
          pickRank = score;
        }
      }
      if (pick >= 0) offer(cell.h3[pick], pickOwner, cell.xs[pick], cell.ys[pick], pickRank);
      continue;
    }
    for (let i = 0; i < cell.h3.length; i++) {
      const lat = cell.lats[i];
      const lng = cell.lngs[i];
      if (lat < south || lat > north || !inRanges(lng, ranges, 0)) continue;
      const h3 = cell.h3[i];
      const owner = owners.get(h3);
      if (owner === undefined) continue;
      scanned += 1;
      if (q.dotZoom === null) {
        if (rows.length >= q.limit) {
          truncated = true;
          continue;
        }
        rows.push({ h3, owner });
        continue;
      }
      offer(h3, owner, cell.xs[i], cell.ys[i], rankOf(owner));
    }
  }
  if (q.dotZoom !== null) {
    for (const b of best.values()) rows.push({ h3: b.h3, owner: b.owner });
  }
  return { rows, scanned, truncated };
}
