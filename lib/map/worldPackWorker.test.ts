import { latLngToCell } from "h3-js";
import { afterEach, describe, expect, it } from "vitest";
import { breathe } from "@/lib/breathe";
import { packView, THIN_FINE_TO_COARSE } from "@/lib/map/worldPack";
import { packInWorker, worldPackForTests, type WorkerLike } from "@/lib/map/worldPackPool";
import { applyRows, createWorldState, viewOf, type WorldState } from "@/lib/map/worldState";

/** Deterministic, so a failure can be replayed. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

const CITIES: [number, number][] = [
  [6.52, 3.37], [-1.29, 36.82], [6.24, -75.58], [40.71, -74.0], [35.68, 139.69], [-33.87, 151.21],
  [64.15, -21.94], [-54.8, -68.3], [0.0, 179.99], [0.0, -179.99],
];

function owner(i: number): string {
  return `0x${i.toString(16).padStart(40, "0")}`;
}

/** Blocks around cities, in runs of one owner, like the table's order. */
function rows(n: number, owners: number, seed: number) {
  const r = rng(seed);
  const out: { h3: string; owner: string }[] = [];
  while (out.length < n) {
    const o = owner(1 + Math.floor(r() ** 2 * owners));
    const [lat, lng] = CITIES[Math.floor(r() * CITIES.length)];
    const run = 1 + Math.floor(r() * 40);
    for (let k = 0; k < run && out.length < n; k++) {
      out.push({ h3: latLngToCell(lat + (r() - 0.5) * 3, lng + (r() - 0.5) * 3, 12), owner: o });
    }
  }
  return out;
}

const TOP = new Set([owner(1), owner(3), owner(7)]);
const rank = (o: string) => (TOP.has(o.toLowerCase()) ? 1 : 0);

function namesFor(state: WorldState): Map<string, string | null> {
  const m = new Map<string, string | null>();
  state.owners.forEach((o, i) => {
    // Nulls, quotes, backslashes, non-ASCII and emoji: JSON escaping must match.
    const pick = i % 6;
    m.set(o, pick === 0 ? null : pick === 1 ? `runner${i}` : pick === 2 ? `q"u\\o${i}` : pick === 3 ? `Jose${i} \u00e9\u00f1` : pick === 4 ? `\u{1f3c3}${i}` : `line\n${i}`);
  });
  return m;
}

async function onMain(state: WorldState, names: Map<string, string | null>) {
  const view = await viewOf(state, rank, breathe);
  return packView(view, state.size, rank, names);
}

function inputFor(state: WorldState, names: Map<string, string | null>) {
  return {
    state,
    ownerRank: Float64Array.from(state.owners, (o) => rank(o)),
    names: state.owners.map((o) => names.get(o) ?? null),
    thinRes: THIN_FINE_TO_COARSE,
  };
}

function same(a: Awaited<ReturnType<typeof onMain>>, b: Awaited<ReturnType<typeof packInWorker>>) {
  expect(b.owners.etag).toBe(a.owners.etag);
  expect(Buffer.from(b.owners.json).equals(Buffer.from(a.owners.json))).toBe(true);
  for (const res of THIN_FINE_TO_COARSE) {
    expect(b.thin[res].etag).toBe(a.thin[res].etag);
    expect(Buffer.from(b.thin[res].json).equals(Buffer.from(a.thin[res].json))).toBe(true);
  }
}

describe("world pack in a worker", () => {
  afterEach(() => worldPackForTests.reset());

  it("gives the same bytes and ETags as the main thread, then again after changes", async () => {
    const state = createWorldState(THIN_FINE_TO_COARSE[0]);
    applyRows(state, rows(60_000, 400, 1));
    // A malformed id: listed under its owner, never a dot.
    applyRows(state, [{ h3: "zz-not-a-cell", owner: owner(5) }]);
    const names = namesFor(state);
    const first = await packInWorker(inputFor(state, names));
    same(await onMain(state, names), first);
    expect(first.groups).toBe(new Set(state.owner.slice(0, state.size)).size);

    // Steals and new blocks, as a rebuild of changes sees them: only the new
    // ids cross to the worker.
    const r = rng(9);
    const steals = Array.from({ length: 500 }, () => ({
      h3: state.h3[Math.floor(r() * state.size)],
      owner: owner(1 + Math.floor(r() * 450)),
    }));
    applyRows(state, [...steals, ...rows(3_000, 450, 2)]);
    const names2 = namesFor(state);
    const second = await packInWorker(inputFor(state, names2));
    same(await onMain(state, names2), second);
    expect(second.owners.etag).not.toBe(first.owners.etag);
  }, 60_000);

  it("a new state starts a new epoch in the same worker", async () => {
    const a = createWorldState(THIN_FINE_TO_COARSE[0]);
    applyRows(a, rows(5_000, 50, 3));
    const names = namesFor(a);
    same(await onMain(a, names), await packInWorker(inputFor(a, names)));
    const b = createWorldState(THIN_FINE_TO_COARSE[0]);
    applyRows(b, rows(4_000, 30, 4));
    const namesB = namesFor(b);
    same(await onMain(b, namesB), await packInWorker(inputFor(b, namesB)));
  }, 60_000);

  it("rejects when the worker dies, and the next call starts a new one", async () => {
    const state = createWorldState(THIN_FINE_TO_COARSE[0]);
    applyRows(state, rows(1_000, 10, 5));
    const names = namesFor(state);
    let exit: ((code: number) => void) | null = null;
    const dying: WorkerLike = {
      postMessage: () => setTimeout(() => exit?.(1), 0),
      on: (event: string, fn: unknown) => {
        if (event === "exit") exit = fn as (code: number) => void;
        if (event === "message") setTimeout(() => (fn as (m: unknown) => void)({ ready: true }), 0);
        return dying;
      },
      terminate: async () => 0,
    };
    worldPackForTests.useSpawn(() => dying);
    await expect(packInWorker(inputFor(state, names))).rejects.toThrow(/exited/);
    expect(worldPackForTests.live()).toBeNull();
    worldPackForTests.reset();
    same(await onMain(state, names), await packInWorker(inputFor(state, names)));
  }, 60_000);
});
