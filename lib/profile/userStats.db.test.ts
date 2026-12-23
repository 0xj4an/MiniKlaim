import { latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/profile
// Checks that the merged queries of B090c give the same figures the separate
// ones did, for a player with two linked wallets.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const A = "0x00000000000000000000000000000000000b9001";
const B = "0x00000000000000000000000000000000000b9002";
const SOLO = "0x00000000000000000000000000000000000b9003";
const ALL = [A, B, SOLO];
// Bogota (two blocks, one city) and Lagos (one block): 2 cities, 2 countries.
const BOG1 = latLngToCell(4.65, -74.06, 12);
const BOG2 = latLngToCell(4.651, -74.061, 12);
const LOS = latLngToCell(6.52, 3.37, 12);

async function cleanup() {
  await client!`delete from hexes where owner_address in ${client!(ALL)}`;
  await client!`delete from runs where user_address in ${client!(ALL)}`;
  await client!`delete from player_wallets where address in ${client!(ALL)}`;
  await client!`delete from users where address in ${client!(ALL)}`;
}

describe.skipIf(!url)("player stats with merged queries (B090b, B090c)", () => {
  let player = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await cleanup();
    for (const a of ALL) await client!`insert into users (address) values (${a})`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${A}, 42220, ${player}, true), (${B}, 42220, ${player}, false)`;
    const run = (a: string, at: string, blocks: number, meters: number) =>
      client!`insert into runs (user_address, started_at, ended_at, hexes_claimed, distance_meters)
        values (${a}, ${at}, ${at}::timestamptz + interval '20 minutes', ${blocks}, ${meters})`;
    await run(A, "2030-03-04T10:00:00Z", 12, 1500);
    await run(A, "2030-03-05T10:00:00Z", 3, 4200);
    await run(B, "2030-03-06T10:00:00Z", 30, 900);
    await run(SOLO, "2030-03-06T10:00:00Z", 7, 700);
    await client!`insert into hexes (h3_id, owner_address, minted_at, country) values
      (${BOG1}, ${A}, now(), 'COL'), (${BOG2}, ${B}, null, 'COL'), (${LOS}, ${B}, now(), 'NGA')`;
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      if (player) await client`delete from players where id = ${player}`;
      await client.end();
    }
  });

  it("sums runs in one query like the four it replaced", async () => {
    const { runsSummaryOf } = await import("@/lib/stats/runsSummary");
    expect(await runsSummaryOf([A, B])).toEqual({
      totalRuns: 3,
      bestRunHexes: 30,
      bestRunDistance: 4200,
      lifetimeDistance: 6600,
    });
    expect(await runsSummaryOf(["0x00000000000000000000000000000000000b9fff"])).toEqual({
      totalRuns: 0,
      bestRunHexes: 0,
      bestRunDistance: 0,
      lifetimeDistance: 0,
    });
  });

  it("answers the profile stats across linked wallets, from either wallet", async () => {
    const { userStats, clearUserStats } = await import("./userStats");
    clearUserStats();
    const s = await userStats(B.toUpperCase().replace("0X", "0x"));
    expect(s).toMatchObject({
      hexesOwned: 3,
      hexesMinted: 2,
      totalRuns: 3,
      bestRunHexes: 30,
      bestRunDistanceMeters: 4200,
      lifetimeDistanceMeters: 6600,
      cityCount: 2,
      countryCount: 2,
    });
    expect(s.mini?.blocks).toBeGreaterThan(0);
    const solo = await userStats(SOLO);
    expect(solo).toMatchObject({ hexesOwned: 0, totalRuns: 1, bestRunHexes: 7, mini: null });
  });

  it("gives the badge stats the same figures", async () => {
    const { computeBadgeStats } = await import("@/lib/onchain/badgeEligibility");
    const s = await computeBadgeStats(A);
    expect(s).toMatchObject({
      totalRuns: 3,
      hexesOwned: 3,
      bestRunHexes: 30,
      bestRunDistance: 4200,
      lifetimeDistance: 6600,
      cityCount: 2,
      countryCount: 2,
    });
    // Three run days in a row across the two wallets.
    expect(s.streak).toBe(3);
  });
});
