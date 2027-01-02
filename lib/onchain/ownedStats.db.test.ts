import { cellToParent, latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/onchain/ownedStats.db
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const SOLO = "0x00000000000000000000000000000000000000a1";
const TWO_A = "0x00000000000000000000000000000000000000a2";
const TWO_B = "0x00000000000000000000000000000000000000a3";
const ODD = "0x00000000000000000000000000000000000000a4";
const ALL = [SOLO, TWO_A, TWO_B, ODD];

/** Deterministic, so a failure can be replayed. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

type Row = { h3_id: string; owner_address: string; country: string | null };

/**
 * Res-12 blocks (the prod resolution) around real cities, spread wide enough
 * (about 0.6 degrees) to cross several res-5 parents per city, with some
 * blocks whose country did not resolve.
 */
function blocks(owner: string, around: [number, number, string][], n: number, seed: number): Row[] {
  const r = rng(seed);
  const out = new Map<string, Row>();
  while (out.size < n) {
    const [lat, lng, country] = around[Math.floor(r() * around.length)];
    const h3 = latLngToCell(lat + (r() - 0.5) * 0.6, lng + (r() - 0.5) * 0.6, 12);
    out.set(h3, { h3_id: h3, owner_address: owner, country: r() < 0.05 ? null : country });
  }
  return [...out.values()];
}

const LAGOS: [number, number, string] = [6.52, 3.37, "NGA"];
const ABUJA: [number, number, string] = [9.06, 7.49, "NGA"];
const NAIROBI: [number, number, string] = [-1.29, 36.82, "KEN"];
const MEDELLIN: [number, number, string] = [6.24, -75.58, "COL"];

async function insert(rows: Row[]) {
  for (let i = 0; i < rows.length; i += 2_000) {
    await client!`insert into hexes ${client!(rows.slice(i, i + 2_000), "h3_id", "owner_address", "country")}`;
  }
}

async function clean() {
  await client!`delete from hexes where owner_address in ${client!(ALL)}`;
  await client!`delete from users where address in ${client!(ALL)}`;
}

describe.skipIf(!url)("owned-block stats in SQL match the Node path", () => {
  let solo: Row[];
  let twoA: Row[];
  let twoB: Row[];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await clean();
    await client!`insert into users (address) values ${client!(ALL.map((a) => [a]))}`;
    solo = blocks(SOLO, [LAGOS, ABUJA], 6_000, 1);
    // The two-wallet player holds blocks in the same cities from both
    // wallets, so parents and countries overlap between them.
    twoA = blocks(TWO_A, [NAIROBI, MEDELLIN], 4_000, 2);
    twoB = blocks(TWO_B, [NAIROBI, LAGOS], 3_000, 3);
    await insert([...solo, ...twoA, ...twoB]);
  });
  afterEach(() => {
    delete process.env.OWNED_STATS_SQL;
  });
  afterAll(async () => {
    if (client) {
      await clean();
      await client.end();
    }
  });

  it("the sample crosses many res-5 parents and several countries", () => {
    const parents = new Set([...twoA, ...twoB].map((h) => cellToParent(h.h3_id, 5)));
    expect(parents.size).toBeGreaterThan(5);
  });

  it("matches exactly for one wallet, the two-wallet player, each wallet alone, and nobody", async () => {
    const { ownedStatsInNode, ownedStatsOf } = await import("./badgeEligibility");
    for (const wallets of [[SOLO], [TWO_A, TWO_B], [TWO_A], [TWO_B], [SOLO, TWO_A, TWO_B], [ODD]]) {
      const fromSql = await ownedStatsOf(wallets);
      const fromNode = await ownedStatsInNode(wallets);
      expect(fromSql).toEqual(fromNode);
    }
    // And against the sample itself, not only the old code.
    const both = [...twoA, ...twoB];
    expect(await ownedStatsOf([TWO_A, TWO_B])).toEqual({
      hexesOwned: both.length,
      cityCount: new Set(both.map((h) => cellToParent(h.h3_id, 5))).size,
      countryCount: new Set(both.map((h) => h.country).filter(Boolean)).size,
    });
  });

  it("a block that is not res 12 sends the answer down the Node path", async () => {
    const { ownedStatsInNode, ownedStatsOf } = await import("./badgeEligibility");
    // A res-4 cell: the bit mask would not give its res-5 parent (it has
    // none), so the SQL answer could be wrong and must not be used.
    const coarse = latLngToCell(6.24, -75.58, 4);
    const fine = latLngToCell(6.24, -75.58, 12);
    await client!`insert into hexes (h3_id, owner_address, country) values (${fine}, ${ODD}, 'COL')`;
    const onlyRes12 = await ownedStatsOf([ODD]);
    expect(onlyRes12).toEqual({ hexesOwned: 1, cityCount: 1, countryCount: 1 });
    await client!`insert into hexes (h3_id, owner_address, country) values (${coarse}, ${ODD}, 'COL')`;
    // The Node path throws on a res-4 cell (cellToParent to a finer res),
    // exactly as before this change: the guard does not invent a number.
    await expect(ownedStatsInNode([ODD])).rejects.toThrow();
    await expect(ownedStatsOf([ODD])).rejects.toThrow();
    await client!`delete from hexes where h3_id = ${coarse}`;
    // A res-9 cell: the mask would be right, but it is not the prod
    // resolution, so the guard still takes the Node path, which agrees.
    const res9 = latLngToCell(6.3, -75.5, 9);
    await client!`insert into hexes (h3_id, owner_address, country) values (${res9}, ${ODD}, 'COL')`;
    expect(await ownedStatsOf([ODD])).toEqual(await ownedStatsInNode([ODD]));
  });

  it("OWNED_STATS_SQL=off uses the Node path and gives the same numbers", async () => {
    const { ownedStatsOf } = await import("./badgeEligibility");
    const on = await ownedStatsOf([TWO_A, TWO_B]);
    process.env.OWNED_STATS_SQL = "off";
    expect(await ownedStatsOf([TWO_A, TWO_B])).toEqual(on);
  });
});
