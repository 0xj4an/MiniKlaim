import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/league/check
// CI has no database, so it is skipped there. The week is in 2028: the
// build suite clears every week from 2029 on.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const WEEK = "2028-02-07";
const wallet = (n: number) => `0x${"a".padStart(35, "0")}${String(n).padStart(5, "0")}`;
const LINKED_A = wallet(1); // two wallets of one player
const LINKED_B = wallet(2);
const VETERAN = wallet(3); // many blocks long ago, seated as a novice
const FRESH = wallet(4); // a real novice
const GONE = "00000000-0000-4000-8000-00000000abcd"; // a player row that was deleted
const ALL = [LINKED_A, LINKED_B, VETERAN, FRESH];

describe.skipIf(!url)("league week check before review", () => {
  let player = "";
  async function cleanup() {
    await client!`delete from league_weeks where week_start = ${WEEK}`;
    await client!`delete from runs where user_address in ${client!(ALL)}`;
    await client!`delete from player_wallets where address in ${client!(ALL)}`;
    await client!`delete from users where address in ${client!(ALL)}`;
    if (player) await client!`delete from players where id = ${player}`;
  }
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await cleanup();
    for (const a of ALL) await client!`insert into users (address) values (${a})`;
    [{ id: player }] = await client!`insert into players default values returning id::text as id`;
    await client!`insert into player_wallets (address, chain_id, player_id) values
      (${LINKED_A}, 42220, ${player}), (${LINKED_B}, 42220, ${player})`;
    const run = (a: string, at: string, blocks: number) =>
      client!`insert into runs (user_address, started_at, ended_at, hexes_claimed)
        values (${a}, ${at}, ${at}::timestamptz + interval '20 minutes', ${blocks})`;
    await run(VETERAN, "2027-10-01T10:00:00Z", 900);
    await run(VETERAN, "2027-10-02T10:00:00Z", 300);
    await run(FRESH, "2028-02-08T10:00:00Z", 40);
    // The linked player's blocks sit on its second wallet.
    await run(LINKED_B, "2027-11-01T10:00:00Z", 1500);

    await client!`insert into league_weeks (week_start) values (${WEEK})`;
    const group = async (level: string, rank: number, position: number) => {
      const [g] = await client!`insert into league_groups (week_start, level, level_rank, idx, position)
        values (${WEEK}, ${level}, ${rank}, 1, ${position}) returning id`;
      return g.id as string;
    };
    const gold = await group("gold", 1, 0);
    const novice = await group("novice", 4, 1);
    const seat = (key: string, g: string, volume: number | null) =>
      client!`insert into league_members (week_start, member_key, group_id, volume)
        values (${WEEK}, ${key}, ${g}, ${volume})`;
    await seat(LINKED_A, gold, 300); // address seat of a wallet that now has a player
    await seat(player, novice, null); // the same player again, mid-week
    await seat(VETERAN, novice, null);
    await seat(FRESH, novice, null);
    await seat(GONE, novice, null);
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      await client.end();
    }
  });

  it("flags double seats, stale keys and experienced novices", async () => {
    const { checkWeek } = await import("./check");
    const res = await checkWeek(WEEK);
    expect(res.seats).toBe(5);

    expect(res.duplicateSeats).toHaveLength(1);
    expect(res.duplicateSeats[0].key).toBe(player);
    expect(res.duplicateSeats[0].seats.map((s) => s.level)).toEqual(["gold", "novice"]);

    expect(res.staleKeys.map((s) => [s.memberKey, s.kind, s.currentKey])).toEqual([
      [LINKED_A, "address-now-player", player],
      [GONE, "player-gone", null],
    ]);

    // The veteran (1,200 blocks) and the linked player (1,500 on its other
    // wallet) are flagged; the fresh novice is not.
    expect(
      res.experiencedNovices.map((n) => [n.memberKey, n.lifetimeBlocks]),
    ).toEqual([
      [player, 1500],
      [VETERAN, 1200],
    ]);
  });

  it("takes a higher bar for experienced novices", async () => {
    const { checkWeek } = await import("./check");
    const res = await checkWeek(WEEK, { experiencedBlocks: 5000 });
    expect(res.experiencedNovices).toEqual([]);
  });
});
