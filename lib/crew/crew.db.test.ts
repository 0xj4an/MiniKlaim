import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/crew
// CI has no database, so it is skipped there. Dates are in 2031.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const W = (n: number) => `0x${"d".padStart(35, "0")}${String(n).padStart(5, "0")}`;
const RECRUITER = W(1);
const M1 = W(2); // counted, clean
const M2 = W(3); // only dirty runs
const OTHER_R = W(4); // a held crew (member with no click)
const M3 = W(5);
const ALT_R = W(6); // a crew whose member is on the recruiter's phone
const ALT_M = W(7);
const ALL = [RECRUITER, M1, M2, OTHER_R, M3, ALT_R, ALT_M];
const WEEK = "2031-01-06";
const NOW = new Date("2031-01-12T20:00:00Z");
const ids: Record<string, string> = {};

async function run(address: string, ended: string, blocks: number, extra: Partial<{ airborne: boolean }> = {}) {
  await client!`insert into runs (user_address, started_at, ended_at, hexes_claimed, airborne)
    values (${address}, ${ended}::timestamptz - interval '20 minutes', ${ended}, ${blocks}, ${extra.airborne ?? false})`;
}

async function cleanup() {
  await client!`delete from crew_weeks where week_start >= '2030-12-01'`;
  await client!`delete from first_capture_grants where user_address in ${client!(ALL)}`;
  await client!`delete from runs where user_address in ${client!(ALL)}`;
  const ps = await client!`select player_id from player_wallets where address in ${client!(ALL)}`;
  await client!`delete from player_wallets where address in ${client!(ALL)}`;
  await client!`delete from users where address in ${client!(ALL)}`;
  if (ps.length) await client!`delete from players where id in ${client!(ps.map((p) => p.player_id))}`;
}

async function player(address: string, name: string | null) {
  await client!`insert into users (address, username) values (${address}, ${name})`;
  const [p] = await client!`insert into players (created_at) values ('2031-01-01T00:00:00Z') returning id::text`;
  await client!`insert into player_wallets (address, chain_id, player_id, is_primary) values (${address}, 42220, ${p.id}, true)`;
  return p.id as string;
}

async function join(member: string, recruiter: string, at: string, clicked: string | null) {
  await client!`update players set referred_by_player = ${recruiter}, referred_at = ${at},
    referred_clicked_at = ${clicked} where id = ${member}`;
}

describe.skipIf(!url)("crew v1 (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await cleanup();
    ids.r = await player(RECRUITER, "crewboss");
    ids.m1 = await player(M1, "crewone");
    ids.m2 = await player(M2, null);
    ids.o = await player(OTHER_R, "heldboss");
    ids.m3 = await player(M3, null);
    ids.ar = await player(ALT_R, "altboss");
    ids.am = await player(ALT_M, null);
    // Two wallets on one phone: each has its own owner key, the install id is the same.
    await client!`update users set owner_key_hash = 'key-' || address where address in (${ALT_R}, ${ALT_M})`;
    const { installHash } = await import("@/lib/installId");
    const { recordInstall } = await import("@/lib/installRecord");
    const phone = installHash("3f2a9c1e-7b4d-4e8a-9c1f-0a1b2c3d4e5f");
    await recordInstall(ids.ar, phone);
    await recordInstall(ids.am, phone);
    await recordInstall(ids.r, installHash("0a0a0a0a-1111-2222-3333-444444444444"));
    await recordInstall(ids.m1, installHash("0b0b0b0b-1111-2222-3333-444444444444"));
    await join(ids.am, ids.ar, "2031-01-06T09:00:00Z", "2031-01-06T08:59:00Z");
    await join(ids.m1, ids.r, "2031-01-06T08:00:00Z", "2031-01-06T07:58:00Z");
    await join(ids.m2, ids.r, "2031-01-06T09:00:00Z", "2031-01-06T08:59:00Z");
    await join(ids.m3, ids.o, "2031-01-06T09:00:00Z", null);
    await run(M1, "2031-01-06T10:00:00Z", 12);
    await run(M1, "2031-01-07T10:00:00Z", 4);
    await run(M1, "2031-01-08T10:00:00Z", 5);
    await run(M1, "2031-01-05T10:00:00Z", 99); // before joining
    await run(M2, "2031-01-07T10:00:00Z", 50, { airborne: true });
    // A clean run whose only block is the guaranteed first one (B104): it
    // must not make M2 counted, give a day or add a block (T&S rule 3).
    await run(M2, "2031-01-08T11:00:00Z", 1);
    await client!`insert into first_capture_grants (run_id, user_address, player_key, h3_id, reason)
      select id, user_address, user_address, 'x', 'start_hex' from runs
      where user_address = ${M2} and ended_at = '2031-01-08T11:00:00Z'`;
    await run(RECRUITER, "2031-01-07T10:00:00Z", 300); // the recruiter's own blocks never count
    await run(M3, "2031-01-06T10:00:00Z", 30);
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      await client.end();
    }
  });

  it("scores the recruiter's crew from clean member runs only", async () => {
    const { crewFor } = await import("./read");
    const { crew, memberOf } = await crewFor(ids.r, NOW);
    expect(memberOf).toBeNull();
    expect(crew).toMatchObject({
      week: WEEK,
      score: 10 + 50 + 10 + 2,
      rank: 1,
      invited: 2,
      counted: 1,
      pending: 1,
      underReview: false,
    });
    expect(crew!.members[0]).toMatchObject({ name: "crewone", counted: true, memberDays: 3, weekBlocks: 21 });
    expect(crew!.members[1]).toMatchObject({ name: null, counted: false, memberDays: 0, weekBlocks: 0 });
  });

  it("shows the member the crew they joined, and a held crew as under review", async () => {
    const { crewFor } = await import("./read");
    expect((await crewFor(ids.m1, NOW)).memberOf).toEqual({ recruiter: "crewboss", counted: true, memberDays: 3 });
    expect((await crewFor(ids.o, NOW)).crew?.underReview).toBe(true);
    const alt = (await crewFor(ids.ar, NOW)).crew;
    expect(alt?.underReview).toBe(true);
    // The held crew with a score (no-click) does not count in the live rank.
    expect((await crewFor(ids.r, NOW)).crew?.crews).toBe(1);
  });

  it("gives no badge figures before any week is reviewed", async () => {
    const { crewBadgeStats } = await import("./stats");
    const none = { countedRecruits: 0, crewBlocks: 0, crewMember: false };
    expect(await crewBadgeStats(ids.r, NOW)).toEqual(none);
    expect(await crewBadgeStats(ids.m1, NOW)).toEqual(none);
  });

  it("freezes a closed week once, and the board shows it only after review, without held crews", async () => {
    const { markCrewWeekReviewed, writeCrewWeek } = await import("./snapshot");
    const { crewLeaderboard } = await import("./read");
    expect(await writeCrewWeek(WEEK, NOW)).toEqual({ reason: "not-closed" });
    const later = new Date("2031-01-13T01:00:00Z");
    expect(await writeCrewWeek(WEEK, later)).toEqual({ ok: true, crews: 3 });
    expect(await writeCrewWeek(WEEK, later)).toEqual({ reason: "already-built" });
    expect((await crewLeaderboard()).week).not.toBe(WEEK);

    expect(await markCrewWeekReviewed(WEEK, ["00000000-0000-0000-0000-000000000000"])).toEqual({
      reason: "not-in-week",
    });
    const [still] = await client!`select reviewed_at from crew_weeks where week_start = ${WEEK}`;
    expect(still.reviewed_at).toBeNull();

    expect(await markCrewWeekReviewed(WEEK)).toEqual({ ok: true, held: 0 });
    expect(await markCrewWeekReviewed(WEEK)).toEqual({ reason: "already-reviewed" });
    expect(await crewLeaderboard()).toEqual({
      week: WEEK,
      crews: [{ rank: 1, name: "crewboss", size: 2, score: 72 }],
    });
  });

  it("gives badge figures from reviewed weeks, nothing for a held crew", async () => {
    const { crewBadgeStats } = await import("./stats");
    const none = { countedRecruits: 0, crewBlocks: 0, crewMember: false };
    const after = new Date("2031-01-20T00:00:00Z");
    expect(await crewBadgeStats(ids.r, after)).toEqual({ countedRecruits: 1, crewBlocks: 21, crewMember: false });
    expect(await crewBadgeStats(ids.m1, after)).toEqual({ countedRecruits: 0, crewBlocks: 0, crewMember: true });
    expect(await crewBadgeStats(ids.o, after)).toEqual(none);
    expect(await crewBadgeStats(ids.ar, after)).toEqual(none);
    // A hold added at a review stops the badges too.
    await client!`update crew_weekly set held = true where recruiter_player = ${ids.r}`;
    expect(await crewBadgeStats(ids.r, after)).toEqual(none);
    expect(await crewBadgeStats(ids.m1, after)).toEqual(none);
    await client!`update crew_weekly set held = false where recruiter_player = ${ids.r}`;
  });

  it("stores the closed week at the first crew read after Monday 00:15Z, once", async () => {
    const { ensureCrewWeek, resetCrewWeekForTests } = await import("./autoWeek");
    resetCrewWeekForTests();
    const monday = new Date("2031-01-20T00:16:00Z");
    await Promise.all([ensureCrewWeek(monday), ensureCrewWeek(monday)]);
    resetCrewWeekForTests(); // a second server
    await ensureCrewWeek(new Date("2031-01-20T00:30:00Z"));
    const weeks = await client!`select reviewed_at from crew_weeks where week_start = '2031-01-13'`;
    expect(weeks).toHaveLength(1);
    expect(weeks[0].reviewed_at).toBeNull();
    const [n] = await client!`select count(*)::int as n from crew_weekly where week_start = '2031-01-13'`;
    expect(n.n).toBeGreaterThan(0);
  });

  it("deleting a recruiter drops their crew rows and clears the members' link", async () => {
    await client!`delete from player_wallets where player_id = ${ids.o}`;
    await client!`delete from players where id = ${ids.o}`;
    const rows = await client!`select 1 from crew_weekly where recruiter_player = ${ids.o}`;
    expect(rows).toHaveLength(0);
    const [m] = await client!`select referred_by_player from players where id = ${ids.m3}`;
    expect(m.referred_by_player).toBeNull();
  });
});
