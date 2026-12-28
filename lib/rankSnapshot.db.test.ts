import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/rankSnapshot
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

// A player with two wallets (3 + 2 blocks), a lone wallet with 4, one with 1.
const P1 = "0x00000000000000000000000000000000000000e1";
const P2 = "0x00000000000000000000000000000000000000e2";
const SOLO = "0x00000000000000000000000000000000000000e3";
const SMALL = "0x00000000000000000000000000000000000000e4";
const ALL = [P1, P2, SOLO, SMALL];
const cells = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `rs-${prefix}-${i}`);

describe.skipIf(!url)("rank snapshot", () => {
  let player = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`delete from hexes where h3_id like 'rs-%'`;
    await client!`delete from player_wallets where address in ${client!(ALL)}`;
    await client!`delete from users where address in ${client!(ALL)}`;
    for (const a of ALL) await client!`insert into users (address) values (${a})`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${P1}, 42220, ${player}, true), (${P2}, 42220, ${player}, false)`;
    const owned: Array<[string, number]> = [[P1, 3], [P2, 2], [SOLO, 4], [SMALL, 1]];
    for (const [owner, n] of owned)
      for (const h of cells(owner.slice(-2), n))
        await client!`insert into hexes (h3_id, owner_address) values (${h}, ${owner})`;
  });
  afterAll(async () => {
    if (client) {
      await client`delete from hexes where h3_id like 'rs-%'`;
      await client`delete from player_wallets where address in ${client(ALL)}`;
      await client`delete from players where id = ${player}`;
      await client`delete from users where address in ${client(ALL)}`;
      await client`delete from rank_snapshot`;
      await client.end();
    }
  });

  it("gives the same rank as the leaderboard ranking, for every wallet", async () => {
    const { db } = await import("@/lib/db");
    const { buildRankSnapshot, rankFromSnapshot } = await import("./rankSnapshot");
    const { clearRankingCache, getRanking, rankForCount } = await import("./leaderboardRanking");
    expect(await buildRankSnapshot(db)).toBeGreaterThan(0);
    clearRankingCache();
    const ranking = await getRanking();
    for (const w of ALL) {
      for (const count of [0, 1, 4, 5, 6]) {
        const got = await rankFromSnapshot(db, w.toUpperCase().replace("0X", "0x"), count);
        expect(got).toBe(
          rankForCount(ranking, ranking.groupOf.get(w), count),
        );
      }
    }
    // At 4 blocks the linked player's group (5) is ahead of SOLO, but never
    // ahead of the player's own wallets.
    const solo = await rankFromSnapshot(db, SOLO, 4);
    expect(await rankFromSnapshot(db, P2, 4)).toBe(solo! - 1);
  });

  it("is rebuilt whole, so a block that changed hands moves the ranks", async () => {
    const { db } = await import("@/lib/db");
    const { buildRankSnapshot, rankFromSnapshot } = await import("./rankSnapshot");
    const before = await rankFromSnapshot(db, SMALL, 1);
    await client!`update hexes set owner_address = ${SMALL} where h3_id like 'rs-e3-%'`;
    await buildRankSnapshot(db);
    // SOLO now holds 0: one group fewer ahead of SMALL.
    expect(await rankFromSnapshot(db, SMALL, 1)).toBe(before! - 1);
    const [{ n }] = await client!`select count(*)::int as n from rank_snapshot where hex_count <= 0`;
    expect(n).toBe(0);
  });

  it("is not used when it is too old or empty", async () => {
    const { db } = await import("@/lib/db");
    const { rankFromSnapshot } = await import("./rankSnapshot");
    await client!`update rank_snapshot set built_at = now() - interval '20 minutes'`;
    expect(await rankFromSnapshot(db, SMALL, 1)).toBeNull();
    expect(await rankFromSnapshot(db, SMALL, 1, 60 * 60_000)).not.toBeNull();
    await client!`delete from rank_snapshot`;
    expect(await rankFromSnapshot(db, SMALL, 1)).toBeNull();
  });
});
