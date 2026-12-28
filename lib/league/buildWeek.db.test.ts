import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/league
// CI has no database, so it is skipped there. Weeks are in 2030 and 2031 so
// no other suite's runs fall in them.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const WEEK = "2030-01-07";
const NEXT = "2030-01-14";
const SMALL = "2031-01-06";

const wallet = (n: number) => `0x${"c".padStart(35, "0")}${String(n).padStart(5, "0")}`;
// 45 wallets ran in the 4 weeks before WEEK; 0 and 1 are one linked player.
const MANY = Array.from({ length: 45 }, (_, i) => wallet(i));
const SMALL_SET = Array.from({ length: 12 }, (_, i) => wallet(500 + i));
const NEWCOMER = wallet(900);
// Back after months away, 4,000 blocks before WEEK: none of them in the 4
// weeks that seat on Monday, most of them on a second linked wallet.
const RETURNER = wallet(901);
const RETURNER_OLD = wallet(902);
const ALL = [...MANY, ...SMALL_SET, NEWCOMER, RETURNER, RETURNER_OLD];

/** A card read after the week is built: never "building". */
function ready<T>(card: T | "building"): T {
  expect(card).not.toBe("building");
  return card as T;
}

async function run(address: string, at: string, blocks: number, minutes = 20) {
  await client!`insert into runs (user_address, started_at, ended_at, hexes_claimed)
    values (${address}, ${at}, ${at}::timestamptz + make_interval(mins => ${minutes}), ${blocks})`;
}

async function cleanup() {
  await client!`delete from league_weeks where week_start >= '2029-01-01'`;
  await client!`delete from runs where user_address in ${client!(ALL)}`;
  await client!`delete from player_wallets where address in ${client!(ALL)}`;
  await client!`delete from users where address in ${client!(ALL)}`;
}

describe.skipIf(!url)("weekly league build", () => {
  let player = "";
  let returner = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await cleanup();
    for (const a of ALL) await client!`insert into users (address) values (${a})`;
    await client!`update users set username = 'linkedtwo' where address = ${MANY[1]}`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${MANY[0]}, 42220, ${player}, true), (${MANY[1]}, 42220, ${player}, false)`;
    // Volume grows with the index: wallet 44 is the strongest.
    for (const [i, a] of MANY.entries()) await run(a, "2029-12-20T10:00:00Z", 10 + i * 10);
    for (const [i, a] of SMALL_SET.entries()) await run(a, "2030-12-28T10:00:00Z", 5 + i);
    [{ id: returner }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${RETURNER}, 42220, ${returner}, true), (${RETURNER_OLD}, 42220, ${returner}, false)`;
    await run(RETURNER, "2029-08-03T10:00:00Z", 400);
    await run(RETURNER_OLD, "2029-09-14T10:00:00Z", 3600);
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      if (player) await client`delete from players where id = ${player}`;
      if (returner) await client`delete from players where id = ${returner}`;
      await client.end();
    }
  });

  it("answers 'building' before the week is built, and a read never builds it (B089)", async () => {
    const { leagueCard, leagueResult, seatAfterRun } = await import("./read");
    const { weekExists } = await import("./buildWeek");
    const monday = new Date("2030-01-07T00:00:30Z");
    expect(await leagueCard(MANY[6], monday)).toBe("building");
    expect(await leagueResult(MANY[6], null, monday)).toBeNull();
    await seatAfterRun(MANY[6], monday);
    expect(await weekExists(WEEK)).toBe(false);
  });

  it("a build that cannot take the lock moves on without waiting", async () => {
    const { ensureWeek, weekExists } = await import("./buildWeek");
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    let locked = () => {};
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = client!.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`league:${WEEK}`}))`;
      locked();
      await held;
    });
    await isLocked;
    const started = Date.now();
    expect(await ensureWeek(WEEK, { wait: false })).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
    release();
    await holder;
    expect(await weekExists(WEEK)).toBe(false);
  });

  it("builds once, even when called at the same time, with groups of 20 to 40", async () => {
    const { ensureWeek } = await import("./buildWeek");
    const built = await Promise.all([ensureWeek(WEEK), ensureWeek(WEEK), ensureWeek(WEEK)]);
    expect(built.filter(Boolean)).toHaveLength(1);
    expect(await ensureWeek(WEEK)).toBe(false);

    const groups = await client!`
      select g.level, count(m.member_key)::int as n from league_groups g
      left join league_members m on m.group_id = g.id
      where g.week_start = ${WEEK} group by g.level, g.level_rank order by g.level_rank`;
    expect(groups.map((g) => g.level)).toEqual(["diamond", "gold"]);
    for (const g of groups) {
      expect(g.n).toBeGreaterThanOrEqual(20);
      expect(g.n).toBeLessThanOrEqual(40);
    }
    // 45 wallets, two of them one player: 44 members.
    expect(groups.reduce((a, g) => a + g.n, 0)).toBe(44);
  });

  it("counts linked wallets as one member, under the player id", async () => {
    const rows = await client!`
      select member_key, volume from league_members
      where week_start = ${WEEK} and member_key in (${player}, ${MANY[0]}, ${MANY[1]})`;
    expect(rows).toEqual([{ member_key: player, volume: 10 + 20 }]);
  });

  it("shows the card with live blocks, rank and the gap to the place above", async () => {
    const { leagueCard } = await import("./read");
    // Gold holds the weaker half. Wallet 5 and 6 run this week.
    await run(MANY[5], "2030-01-08T09:00:00Z", 30);
    await run(MANY[6], "2030-01-09T09:00:00Z", 12);
    await run(MANY[6], "2030-01-10T09:00:00Z", 10);
    const card = ready(await leagueCard(MANY[6], new Date("2030-01-10T12:00:00Z")));
    expect(card?.group.level).toBe("gold");
    expect(card?.group.week).toMatchObject({ start: WEEK, dryRun: false });
    expect(card?.group.played).toBe(2);
    expect(card).toMatchObject({ rank: 2, blocks: 22 });
    expect(card?.duel).toMatchObject({ kind: "gap", blocks: 9, place: 1 });
    const leader = ready(await leagueCard(MANY[5], new Date("2030-01-10T12:00:00Z")));
    expect(leader?.duel).toMatchObject({ kind: "lead", blocks: 8 });
  });

  it("seats a first-time runner mid-week in a new novice group", async () => {
    const { leagueCard } = await import("./read");
    const now = new Date("2030-01-10T12:00:00Z");
    expect(ready(await leagueCard(NEWCOMER, now))).toBeNull();
    await run(NEWCOMER, "2030-01-10T10:00:00Z", 4);
    const card = ready(await leagueCard(NEWCOMER, now));
    expect(card?.group.level).toBe("novice");
    expect(card).toMatchObject({ rank: 1, blocks: 4 });
  });

  it("seats a returning 4,000-block player mid-week in the lowest Monday group, never in novice", async () => {
    const { leagueCard } = await import("./read");
    const { blocksBefore } = await import("./buildWeek");
    const { db } = await import("@/lib/db");
    expect(await blocksBefore(db, WEEK, returner)).toBe(4000);
    const now = new Date("2030-01-10T12:00:00Z");
    // A run with no blocks, so the podiums the later cases check stay as they are.
    await run(RETURNER, "2030-01-10T11:00:00Z", 0);
    const card = ready(await leagueCard(RETURNER, now));
    // 45 players make two groups, diamond and gold: gold is the lowest one.
    expect(card?.group.level).toBe("gold");
    const seats = await client!`
      select g.level from league_members m join league_groups g on g.id = m.group_id
      where m.week_start = ${WEEK} and m.member_key = ${returner}`;
    expect(seats).toEqual([{ level: "gold" }]);
  });

  it("shows the board with '-' rows for members who did not run, and the player's name", async () => {
    const { leagueBoard, leagueCard } = await import("./read");
    await run(MANY[1], "2030-01-11T09:00:00Z", 3);
    const card = ready(await leagueCard(MANY[0], new Date("2030-01-11T12:00:00Z")));
    const board = await leagueBoard(card!.group.id, MANY[0]);
    const me = board!.rows.find((r) => r.you);
    expect(me).toMatchObject({ name: "linkedtwo", blocks: 3 });
    const idle = board!.rows.filter((r) => r.rank === null);
    expect(idle.length).toBe(board!.rows.length - board!.group.played);
    expect(idle.every((r) => r.blocks === null)).toBe(true);
  });

  it("closes the week at the next build and moves the top 3 up", async () => {
    // A run that ends after Sunday 23:59:59Z does not count.
    await run(MANY[7], "2030-01-13T23:50:00Z", 100, 30);
    const { ensureWeek } = await import("./buildWeek");
    expect(await ensureWeek(NEXT)).toBe(true);

    const gold = await client!`
      select m.member_key, m.final_rank, m.score from league_members m
      join league_groups g on g.id = m.group_id
      where m.week_start = ${WEEK} and g.level = 'gold' and m.final_rank is not null
      order by m.final_rank`;
    expect(gold.map((r) => [r.member_key, r.final_rank, r.score])).toEqual([
      [MANY[5], 1, 30],
      [MANY[6], 2, 22],
      [player, 3, 3],
      // Ran with no blocks: ranked, no podium.
      [returner, 4, 0],
    ]);
    const closed = await client!`select closed_at from league_weeks where week_start = ${WEEK}`;
    expect(closed[0].closed_at).not.toBeNull();

    const moved = await client!`
      select m.member_key, g.level, m.promoted_from from league_members m
      join league_groups g on g.id = m.group_id
      where m.week_start = ${NEXT} and m.member_key in (${MANY[5]}, ${MANY[6]}, ${player})`;
    expect(moved).toHaveLength(3);
    for (const m of moved) expect(m).toMatchObject({ level: "diamond", promoted_from: "gold" });
  });

  it("gives the Sunday result with the next level and counts podiums across linked wallets", async () => {
    const { leagueResult, leaguePodiums } = await import("./read");
    const res = await leagueResult(MANY[1], null, new Date("2030-01-15T12:00:00Z"));
    expect(res).toMatchObject({
      week: WEEK,
      rank: 3,
      blocks: 3,
      podium: true,
      reviewed: false,
      badgeHeld: false,
      next: { level: "diamond", promoted: true },
    });
    // Not reviewed yet: no podium counts for the badge.
    expect(await leaguePodiums(MANY[0])).toBe(0);
    expect(await leaguePodiums(MANY[40])).toBe(0);
  });

  it("counts a podium for badges only once T&S reviewed the week, not held, after 3 run days", async () => {
    const { leaguePodiums } = await import("./read");
    const { markWeekReviewed, weekPodiums } = await import("./review");
    const podiums = await weekPodiums(WEEK);
    expect(podiums.find((p) => p.key === player)?.wallets).toEqual([MANY[0], MANY[1]].sort());

    expect(await markWeekReviewed(WEEK, [MANY[40]])).toEqual({
      ok: false,
      reason: "not-a-podium",
      key: MANY[40],
    });
    expect(await markWeekReviewed(NEXT, [])).toEqual({ ok: false, reason: "not-closed" });
    const res = await markWeekReviewed(WEEK, [MANY[6]]);
    expect(res).toMatchObject({ ok: true, held: 1 });
    expect(await markWeekReviewed(WEEK, [])).toEqual({ ok: false, reason: "already-reviewed" });

    // The linked player ran on 2 days only (12-20 and 01-11): no badge yet.
    expect(await leaguePodiums(MANY[0])).toBe(0);
    await run(MANY[0], "2030-01-12T09:00:00Z", 1);
    expect(await leaguePodiums(MANY[1])).toBe(1);
    // Wallet 5 ran on 12-20 and 01-08; one more day makes 3.
    await run(MANY[5], "2030-01-09T09:00:00Z", 1);
    expect(await leaguePodiums(MANY[5])).toBe(1);
    // Wallet 6 has 3 days but T&S held its podium.
    expect(await leaguePodiums(MANY[6])).toBe(0);
  });

  it("keeps last weeks' finishers within one level of their best level", async () => {
    const { floorsFor } = await import("./buildWeek");
    const { db } = await import("@/lib/db");
    const floors = await floorsFor(db, "2030-01-21");
    // Gold finishers in WEEK may not drop below silver (level rank 2); NEXT
    // is not closed, so their diamond seat there sets nothing yet.
    expect(floors.get(MANY[5])).toBe(2);
    expect(floors.get(player)).toBe(2);
    // Members who did not run in WEEK finished nowhere.
    expect(floors.has(MANY[44])).toBe(false);
    // The newcomer finished in novice: no floor.
    expect(floors.has(NEWCOMER)).toBe(false);
  });

  it("puts everyone in one league when under 40 players", async () => {
    const { ensureWeek } = await import("./buildWeek");
    expect(await ensureWeek(SMALL)).toBe(true);
    const groups = await client!`
      select g.level, count(m.member_key)::int as n from league_groups g
      left join league_members m on m.group_id = g.id
      where g.week_start = ${SMALL} group by g.level`;
    expect(groups).toEqual([{ level: "single", n: 12 }]);
    const [week] = await client!`select single_league from league_weeks where week_start = ${SMALL}`;
    expect(week.single_league).toBe(true);
  });

  it("builds nothing before the first league week", async () => {
    const { ensureWeek } = await import("./buildWeek");
    expect(await ensureWeek("2026-12-14")).toBe(false);
    const rows = await client!`select 1 from league_weeks where week_start = '2026-12-14'`;
    expect(rows).toHaveLength(0);
  });
});
