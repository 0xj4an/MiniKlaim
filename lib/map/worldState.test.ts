import { cellToLatLng, cellToParent, getRes0Cells, latLngToCell } from "h3-js";
import { describe, expect, it } from "vitest";
import type { ClaimedHexRow } from "@/lib/map/claimedView";
import { groupByOwner } from "@/lib/map/worldHexes";
import { thinToParents } from "@/lib/map/worldThin";
import { thinForDots } from "@/lib/map/runDots";
import {
  applyFullReadRows,
  applyRows,
  blocksInBox,
  createWorldState,
  fastParent,
  parentKey,
  fullReadSawAll,
  slotOf,
  startFullRead,
  viewOf,
} from "./worldState";

const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const C = "0x00000000000000000000000000000000000000c3";
const none = () => Promise.resolve();

/** A spread of real blocks over several parent cells, three owners. */
function world(n: number): ClaimedHexRow[] {
  const rows: ClaimedHexRow[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < n; i++) {
    const h3 = latLngToCell(6.2 + (i % 40) * 0.02, -75.6 + Math.floor(i / 40) * 0.03, 12);
    if (seen.has(h3)) continue;
    seen.add(h3);
    rows.push({ h3, owner: [A, B, C][i % 3], ownerUsername: null });
  }
  return rows;
}

const byId = (rows: ClaimedHexRow[]) =>
  rows.map((r) => `${r.h3}:${r.owner}`).sort();

describe("world state", () => {
  it("counts only rows that change something", () => {
    const state = createWorldState(4);
    const rows = world(300);
    expect(applyRows(state, rows)).toBe(rows.length);
    expect(state.size).toBe(rows.length);
    // The same rows again: the overlap every refresh re-reads.
    expect(applyRows(state, rows)).toBe(0);
    // A steal changes one block and adds none.
    expect(applyRows(state, [{ h3: rows[0].h3, owner: C }])).toBe(
      rows[0].owner === C ? 0 : 1,
    );
    expect(state.size).toBe(rows.length);
  });

  it("thins to the same winners as thinning the whole table", async () => {
    const rows = world(1200);
    const rank = (owner: string) => (owner === B ? 1 : 0);
    const state = createWorldState(4);
    // Fed in two halves and out of order, as changes arrive.
    applyRows(state, rows.slice(600).reverse());
    applyRows(state, rows.slice(0, 600));
    const view = await viewOf(state, rank, none);
    expect(view.finest).toEqual(thinToParents(rows, 4, rank));
  });

  it("follows a steal: the new owner holds the block and can win the cell", async () => {
    const rows = world(900);
    const rank = (owner: string) => (owner === B ? 1 : 0);
    const state = createWorldState(4);
    applyRows(state, rows);
    const stolen = rows.map((r, i) => (i % 7 === 0 ? { ...r, owner: B } : r));
    applyRows(state, stolen.filter((_, i) => i % 7 === 0));
    const view = await viewOf(state, rank, none);
    expect(view.finest).toEqual(thinToParents(stolen, 4, rank));
    const got = [...view.groups.values()].flatMap((g) =>
      g.h3.map((h3) => ({ h3, owner: g.owner, ownerUsername: null })),
    );
    const want = groupByOwner(stolen).flatMap((g) =>
      g.h3.map((h3) => ({ h3, owner: g.owner, ownerUsername: null })),
    );
    expect(byId(got)).toEqual(byId(want));
  });

  it("keeps a malformed id under its owner and out of the dots", async () => {
    const state = createWorldState(4);
    const good = world(3);
    applyRows(state, [...good, { h3: "not-a-cell", owner: A }]);
    const view = await viewOf(state, () => 0, none);
    expect(state.size).toBe(good.length + 1);
    expect(view.groups.get(A)?.h3).toContain("not-a-cell");
    expect(view.finest.some((r) => r.h3 === "not-a-cell")).toBe(false);
  });

  it("hands the process back while it walks", async () => {
    const state = createWorldState(4);
    const rows: { h3: string; owner: string }[] = [];
    for (let i = 0; i < 25_000; i++) {
      rows.push({ h3: latLngToCell(-34 + i * 0.0004, 18.4, 12), owner: A });
    }
    applyRows(state, rows);
    let breaths = 0;
    await viewOf(state, () => 0, async () => {
      breaths += 1;
    });
    expect(breaths).toBeGreaterThan(0);
  });
});

describe("blocks in a box", () => {
  // Blocks over Medellin, and over Fiji either side of 180.
  const medellin = world(400);
  const shifted = (lat: number, lng: number, i: number) =>
    latLngToCell(lat + (i % 20) * 0.01, lng + Math.floor(i / 20) * 0.01, 12);
  const fiji: ClaimedHexRow[] = [];
  for (let i = 0; i < 60; i++) {
    fiji.push({ h3: shifted(-17.5, i < 30 ? 179.8 : -179.9, i % 30), owner: A, ownerUsername: null });
  }
  const unique = (rows: ClaimedHexRow[]) => [...new Map(rows.map((r) => [r.h3, r])).values()];
  const all = unique([...medellin, ...fiji]);
  const state = createWorldState(4);
  applyRows(state, all);
  const rank = (o: string) => (o === B ? 1 : 0);
  const centre = (h3: string) => cellToLatLng(h3);

  it("files every block once, with its position", () => {
    let n = 0;
    for (const c of state.spatial.values()) n += c.slots.length;
    expect(n).toBe(all.length);
    // A steal moves no block.
    applyRows(state, [{ h3: all[0].h3, owner: C }]);
    let m = 0;
    for (const c of state.spatial.values()) m += c.slots.length;
    expect(m).toBe(all.length);
    applyRows(state, [{ h3: all[0].h3, owner: all[0].owner }]);
  });

  it("returns exactly the blocks inside the box, with their owner now", () => {
    const box = { west: -75.6, south: 6.2, east: -75.3, north: 6.5 };
    const { rows, truncated } = blocksInBox(state, { ...box, dotZoom: null, rank, limit: 1e6 });
    const expected = all.filter((r) => {
      const [lat, lng] = centre(r.h3);
      return lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east;
    });
    expect(truncated).toBe(false);
    expect(expected.length).toBeGreaterThan(10);
    expect(byId(rows.map((r) => ({ ...r, ownerUsername: null })))).toEqual(byId(expected));
  });

  it("thins to the same dots the phone would", () => {
    const box = { west: -76, south: 6, east: -74, north: 8 };
    const zoom = 11.3;
    const { rows } = blocksInBox(state, { ...box, dotZoom: zoom, rank, limit: 1e6 });
    const inBox = all.filter((r) => {
      const [lat, lng] = centre(r.h3);
      return lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east;
    });
    const phone = thinForDots(inBox, zoom, (r) => rank(r.owner));
    expect(byId(rows.map((r) => ({ ...r, ownerUsername: null })))).toEqual(byId(phone));
  });

  it("keeps one candidate per cell for a view of the world", () => {
    const { rows } = blocksInBox(state, {
      west: -180, south: -90, east: 180, north: 90, dotZoom: 2, rank, limit: 1e6,
    });
    // Two places far apart: at least a dot for each, never more than cells.
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.length).toBeLessThanOrEqual(state.spatial.size);
    const owners = new Map(all.map((r) => [r.h3, r.owner]));
    for (const r of rows) expect(owners.get(r.h3)).toBe(r.owner);
    // A top-ten block wins its cell when one is there.
    const fijiOnly = blocksInBox(state, {
      west: 179, south: -18, east: 181, north: -16, dotZoom: 2, rank: (o) => (o === A ? 1 : 0), limit: 1e6,
    });
    for (const r of fijiOnly.rows) expect(r.owner).toBe(A);
  });

  it("covers a view across the antimeridian", () => {
    const { rows } = blocksInBox(state, {
      west: 179, south: -18, east: 181, north: -16, dotZoom: null, rank, limit: 1e6,
    });
    expect(rows.length).toBe(unique(fiji).length);
  });

  it("clips a view that holds too many blocks", () => {
    const { rows, truncated } = blocksInBox(state, {
      west: -180, south: -90, east: 180, north: 90, dotZoom: null, rank, limit: 50,
    });
    expect(rows.length).toBe(50);
    expect(truncated).toBe(true);
  });
});

describe("parent cells by bit arithmetic", () => {
  const halvesOf = (id: string): [number, number] => [
    parseInt(id.slice(0, id.length - 8), 16) >>> 0,
    parseInt(id.slice(-8), 16) >>> 0,
  ];

  it("matches h3-js for every parent resolution, over the whole globe", () => {
    // A block in each of the 122 base cells (pentagons included), at
    // several resolutions, against every coarser parent.
    let checked = 0;
    for (const base of getRes0Cells()) {
      const [lat, lng] = cellToLatLng(base);
      for (const res of [7, 9, 12, 15]) {
        const cell = latLngToCell(lat + 0.001, lng + 0.001, res);
        const [hi, lo] = halvesOf(cell);
        for (let p = 0; p <= res; p++) {
          expect(fastParent(hi, lo, p)).toBe(cellToParent(cell, p));
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(122 * 40);
  });

  it("gives one number per parent cell, and a different one for another parent", () => {
    // Blocks spread over every base cell and, around one city, over many
    // neighbouring parents: the number and the parent's id must agree both ways.
    const ids: string[] = [];
    for (const base of getRes0Cells()) {
      const [lat, lng] = cellToLatLng(base);
      ids.push(latLngToCell(lat + 0.001, lng + 0.001, 12));
    }
    for (let i = 0; i < 400; i++) {
      ids.push(latLngToCell(6.2 + (i % 20) * 0.05, -75.6 + Math.floor(i / 20) * 0.05, 12));
    }
    for (const res of [2, 3, 4, 7]) {
      const byKey = new Map<number, string>();
      const byParent = new Map<string, number>();
      for (const id of ids) {
        const [hi, lo] = halvesOf(id);
        const key = parentKey(hi, lo, res);
        const parent = fastParent(hi, lo, res);
        expect(key).not.toBeNull();
        expect(byKey.get(key!) ?? parent).toBe(parent);
        expect(byParent.get(parent!) ?? key).toBe(key);
        byKey.set(key!, parent!);
        byParent.set(parent!, key!);
      }
      expect(byKey.size).toBeGreaterThan(res === 7 ? 300 : 100);
    }
    expect(parentKey(0, 0, 4)).toBeNull();
  });

  it("leaves to h3-js what is not a finer cell", () => {
    const cell = latLngToCell(6.2, -75.6, 5);
    const [hi, lo] = halvesOf(cell);
    expect(fastParent(hi, lo, 7)).toBeNull();
    expect(fastParent(0, 0, 4)).toBeNull();
  });
});

describe("a whole read applied in place", () => {
  it("costs only the new blocks and owners, and notices a block that left", () => {
    const state = createWorldState(4);
    const rows = world(300);
    applyRows(state, rows);
    const before = state.size;
    // Same table, one steal, two new blocks.
    const later = rows.map((r, i) => (i === 5 ? { ...r, owner: C === r.owner ? A : C } : r));
    const fresh = [
      { h3: latLngToCell(-1.29, 36.82, 12), owner: A },
      { h3: latLngToCell(6.52, 3.37, 12), owner: B },
    ];
    const mark = startFullRead(state);
    const changed =
      applyFullReadRows(state, mark, later.slice(0, 150)) +
      applyFullReadRows(state, mark, [...later.slice(150), ...fresh]);
    expect(changed).toBe(3);
    expect(state.size).toBe(before + 2);
    expect(fullReadSawAll(state, mark)).toBe(true);
    expect(slotOf(state, fresh[1].h3)).toBe(before + 1);

    // A read that misses a block says so, so the caller can rebuild.
    const short = startFullRead(state);
    applyFullReadRows(state, short, later.slice(1));
    expect(fullReadSawAll(state, short)).toBe(false);
  });
});
