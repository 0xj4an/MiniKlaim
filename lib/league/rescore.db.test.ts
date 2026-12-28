import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/league/rescore
// CI has no database, so it is skipped there. Weeks are in 2028: the build
// suite clears every week from 2029 on.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const WEEK = "2028-01-03";
const REVIEWED = "2028-01-10";
const wallet = (n: number) => `0x${"f".padStart(35, "0")}${String(n).padStart(5, "0")}`;
const A = wallet(1);
const B = wallet(2);
const C = wallet(3);
const ALL = [A, B, C];

async function cleanup() {
  await client!`delete from league_weeks where week_start in (${WEEK}, ${REVIEWED})`;
  await client!`delete from runs where user_address in ${client!(ALL)}`;
  await client!`delete from users where address in ${client!(ALL)}`;
}

describe.skipIf(!url)("rank a closed week again before its review", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await cleanup();
    for (const a of ALL) await client!`insert into users (address) values (${a})`;
    for (const w of [WEEK, REVIEWED]) {
      await client!`insert into league_weeks (week_start, closed_at, reviewed_at)
        values (${w}, now(), ${w === REVIEWED ? new Date() : null})`;
      const [g] = await client!`insert into league_groups (week_start, level, level_rank, idx, position)
        values (${w}, 'gold', 1, 1, 0) returning id`;
      // As written at close: A scored 0 (its runs sat under another key then),
      // B first, C, who never ran, with a stale rank.
      await client!`insert into league_members (week_start, member_key, group_id, volume, final_rank, score, days_played)
        values (${w}, ${A}, ${g.id}, 100, null, 0, 0), (${w}, ${B}, ${g.id}, 90, 1, 20, 1),
          (${w}, ${C}, ${g.id}, 80, 2, 5, 1)`;
    }
    const run = (a: string, at: string, blocks: number) =>
      client!`insert into runs (user_address, started_at, ended_at, hexes_claimed)
        values (${a}, ${at}, ${at}::timestamptz + interval '20 minutes', ${blocks})`;
    await run(A, "2028-01-04T10:00:00Z", 50);
    await run(B, "2028-01-05T10:00:00Z", 20);
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      await client.end();
    }
  });

  const ranks = async (w: string) =>
    Object.fromEntries(
      (await client!`select member_key, final_rank, score from league_members where week_start = ${w}`).map(
        (r) => [r.member_key, [r.final_rank, r.score]],
      ),
    );

  it("lists the new ranks on a dry run and writes nothing", async () => {
    const { rescoreClosedWeek } = await import("./buildWeek");
    const res = await rescoreClosedWeek(WEEK);
    expect(res.ok).toBe(true);
    if (!("changes" in res)) return;
    expect(res.changes.map((c) => [c.key, c.after.rank, c.after.score]).sort()).toEqual(
      [
        [A, 1, 50],
        [B, 2, 20],
        [C, null, 0],
      ].sort(),
    );
    expect(await ranks(WEEK)).toEqual({ [A]: [null, 0], [B]: [1, 20], [C]: [2, 5] });
  });

  it("writes the ranks with write, and refuses a reviewed week", async () => {
    const { rescoreClosedWeek } = await import("./buildWeek");
    const res = await rescoreClosedWeek(WEEK, { dryRun: false });
    expect(res).toMatchObject({ ok: true, podiumsBefore: 2, podiumsAfter: 2 });
    expect(await ranks(WEEK)).toEqual({ [A]: [1, 50], [B]: [2, 20], [C]: [null, 0] });
    // A second run changes nothing.
    const again = await rescoreClosedWeek(WEEK, { dryRun: false });
    expect("changes" in again && again.changes).toEqual([]);

    expect(await rescoreClosedWeek(REVIEWED, { dryRun: false })).toEqual({
      ok: false,
      reason: "already-reviewed",
    });
    expect(await ranks(REVIEWED)).toEqual({ [A]: [null, 0], [B]: [1, 20], [C]: [2, 5] });
  });
});
