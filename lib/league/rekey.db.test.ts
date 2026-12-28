import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { weekStartOf } from "./rules";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/league/rekey
// CI has no database, so it is skipped there. The link case uses weeks in
// 2032 so no other suite's runs fall in them.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const PREV = "2032-01-05";
const WEEK = "2032-01-12";
const NEXT = "2032-01-19";
const IN_WEEK = new Date("2032-01-14T12:00:00Z");

const wallet = (n: number) =>
  `0x${"d".padStart(35, "0")}${String(n).padStart(5, "0")}`;
const OLD = wallet(1); // the wallet the player ran on for weeks
const NEW = wallet(2); // the wallet they started this week and linked the old one to
const LONE = wallet(3); // a wallet with no player row yet
const ALL = [OLD, NEW, LONE];

async function group(
  week: string,
  level: string,
  rank: number,
  idx: number,
): Promise<string> {
  const [g] =
    await client!`insert into league_groups (week_start, level, level_rank, idx, position)
    values (${week}, ${level}, ${rank}, ${idx}, ${idx}) returning id`;
  return g.id;
}

async function run(address: string, at: string, blocks: number) {
  await client!`insert into runs (user_address, started_at, ended_at, hexes_claimed)
    values (${address}, ${at}, ${at}::timestamptz + interval '20 minutes', ${blocks})`;
}

const thisWeek = weekStartOf(new Date());
const loneGroups: string[] = [];

async function cleanup() {
  await client!`delete from league_weeks where week_start >= '2032-01-01' and week_start < '2033-01-01'`;
  if (loneGroups.length)
    await client!`delete from league_groups where id in ${client!(loneGroups)}`;
  await client!`delete from runs where user_address in ${client!(ALL)}`;
  const ids =
    await client!`select player_id from player_wallets where address in ${client!(ALL)}`;
  await client!`delete from player_wallets where address in ${client!(ALL)}`;
  await client!`delete from users where address in ${client!(ALL)}`;
  if (ids.length)
    await client!`delete from players where id in ${client!(ids.map((r) => r.player_id))}`;
}

describe.skipIf(!url)("league re-key when a player key changes", () => {
  let oldPlayer = "";
  let newPlayer = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await cleanup();
    for (const a of ALL)
      await client!`insert into users (address) values (${a})`;
    [{ id: oldPlayer }] =
      await client!`insert into players default values returning id`;
    [{ id: newPlayer }] =
      await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${OLD}, 42220, ${oldPlayer}, true), (${NEW}, 42220, ${newPlayer}, true)`;
    await client!`insert into league_weeks (week_start, closed_at) values (${PREV}, now())`;
    await client!`insert into league_weeks (week_start) values (${WEEK})`;
    // Last week the old key finished 2nd in silver; this Monday it was seated
    // in gold with its volume. The new wallet joined a novice group mid-week.
    const silver = await group(PREV, "silver", 2, 1);
    const gold = await group(WEEK, "gold", 1, 1);
    const novice = await group(WEEK, "novice", 4, 1);
    await client!`insert into league_members (week_start, member_key, group_id, volume, final_rank, score)
      values (${PREV}, ${oldPlayer}, ${silver}, 3100, 2, 900)`;
    await client!`insert into league_members (week_start, member_key, group_id, volume)
      values (${WEEK}, ${oldPlayer}, ${gold}, 3800)`;
    await client!`insert into league_members (week_start, member_key, group_id)
      values (${WEEK}, ${newPlayer}, ${novice})`;
    // Blocks behind the two Monday volumes: 3100 before PREV, 3800 before WEEK.
    await run(OLD, "2031-12-20T10:00:00Z", 3100);
    await run(OLD, "2032-01-07T10:00:00Z", 700);
    await run(OLD, "2032-01-13T10:00:00Z", 40);
    await run(NEW, "2032-01-14T10:00:00Z", 25);
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      await client.end();
    }
  });

  it("keeps the Monday seat over a mid-week join (unit)", async () => {
    const { keepRow } = await import("./rekey");
    const base = { weekStart: WEEK, finalRank: null, joinedAt: new Date(0) };
    const seat = { ...base, memberKey: "a", levelRank: 1, volume: 3800 };
    const join = { ...base, memberKey: "b", levelRank: 0, volume: null };
    expect(keepRow([join, seat])).toBe(seat);
    const low = { ...base, memberKey: "c", levelRank: 3, volume: 10 };
    expect(keepRow([low, seat])).toBe(seat);
  });

  it("moves two linked wallets onto one key: seat, history and the week's score", async () => {
    // What redeemLinkCode does: the old wallet joins the new player and the
    // old player row goes away.
    await client!`update player_wallets set player_id = ${newPlayer}, is_primary = false
      where address = ${OLD}`;
    await client!`delete from players where id = ${oldPlayer}`;

    const { findStaleKeys, rekeyLeague } = await import("./rekey");
    // The repair script finds the old key and its one successor by volume.
    const stale = await findStaleKeys({ now: IN_WEEK });
    expect(stale.filter((s) => s.from === oldPlayer)).toEqual([
      {
        from: oldPlayer,
        to: newPlayer,
        why: "player-gone",
        weeks: [PREV, WEEK],
        candidates: [newPlayer],
      },
    ]);

    // A dry run lists the changes and leaves the rows as they are.
    const dry = await rekeyLeague([OLD, oldPlayer], newPlayer, {
      now: IN_WEEK,
      dryRun: true,
    });
    expect(dry).toMatchObject({ moved: 2, dropped: 1 });
    expect(dry.actions).toEqual([
      { weekStart: PREV, kept: oldPlayer, dropped: [], to: newPlayer },
      { weekStart: WEEK, kept: oldPlayer, dropped: [newPlayer], to: newPlayer },
    ]);
    const still =
      await client!`select 1 from league_members where member_key = ${oldPlayer}`;
    expect(still).toHaveLength(2);

    expect(
      await rekeyLeague([OLD, oldPlayer], newPlayer, { now: IN_WEEK }),
    ).toMatchObject({
      moved: 2,
      dropped: 1,
    });

    const left =
      await client!`select m.week_start::text as week, g.level, m.volume, m.final_rank
      from league_members m join league_groups g on g.id = m.group_id
      where m.member_key in (${oldPlayer}, ${newPlayer}) order by m.week_start`;
    expect(left).toEqual([
      { week: PREV, level: "silver", volume: 3100, final_rank: 2 },
      { week: WEEK, level: "gold", volume: 3800, final_rank: null },
    ]);
    const orphans =
      await client!`select 1 from league_members where member_key = ${oldPlayer}`;
    expect(orphans).toHaveLength(0);

    // The week scores both wallets under the one key.
    const { db } = await import("@/lib/db");
    const { weekScores, floorsFor } = await import("./buildWeek");
    const scores = await weekScores(db, WEEK, [newPlayer], "live");
    expect(scores.get(newPlayer)).toMatchObject({
      score: 65,
      daysPlayed: 2,
      played: true,
    });
    // Last week's finish now sets the player's floor for the next build.
    expect((await floorsFor(db, NEXT)).has(newPlayer)).toBe(true);

    // A second call finds nothing left to move.
    expect(
      await rekeyLeague([OLD, oldPlayer], newPlayer, { now: IN_WEEK }),
    ).toEqual({
      moved: 0,
      dropped: 0,
      actions: [],
    });
  });

  it("a wallet's first player row takes over the seat it held by address", async () => {
    await client!`insert into league_weeks (week_start) values (${thisWeek}) on conflict do nothing`;
    const g = await group(thisWeek, "novice", 4, 9000);
    loneGroups.push(g);
    await client!`insert into league_members (week_start, member_key, group_id, volume)
      values (${thisWeek}, ${LONE}, ${g}, 120)`;

    const { ensurePlayer } = await import("@/lib/players");
    const { findStaleKeys } = await import("./rekey");
    // Before: nothing stale, the address has no player row yet.
    expect((await findStaleKeys()).some((s) => s.from === LONE)).toBe(false);
    const id = await ensurePlayer(LONE, 42220);
    const seats =
      await client!`select member_key, volume from league_members where group_id = ${g}`;
    expect(seats).toEqual([{ member_key: id, volume: 120 }]);
    // Seen again: same player, nothing moves.
    expect(await ensurePlayer(LONE, 42220)).toBe(id);
  });
});
