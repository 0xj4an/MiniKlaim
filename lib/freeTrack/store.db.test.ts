import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/freeTrack/store.db.test.ts
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const A = "0x00000000000000000000000000000000000f7e01"; // the player
const A2 = "0x00000000000000000000000000000000000f7e02"; // A's second wallet
const B = "0x00000000000000000000000000000000000f7e03"; // plays one day only
const ALL = [A, A2, B];
const ID = "test-free-2030w10";
const OPENS = new Date("2030-03-04T00:00:00Z");
const CLOSES = new Date("2030-03-11T00:00:00Z");
const day = (n: number, h = 12) => new Date(OPENS.getTime() + n * 86_400_000 + h * 3_600_000);

const playerIds: string[] = [];

async function clean() {
  await client!`delete from free_track_completions where challenge_id = ${ID}`;
  await client!`delete from free_track_weeks where challenge_id = ${ID}`;
  await client!`delete from challenges where id = ${ID}`;
  await client!`delete from runs where user_address = any(${ALL})`;
  await client!`delete from player_wallets where address = any(${ALL})`;
  if (playerIds.length) {
    await client!`delete from players where id = any(${playerIds})`;
    playerIds.length = 0;
  }
  await client!`delete from users where address = any(${ALL})`;
}

async function run(addr: string, d: number, blocks: number) {
  await client!`insert into runs (user_address, started_at, ended_at, hexes_claimed, time_zone)
    values (${addr}, ${day(d)}, ${day(d, 13)}, ${blocks}, ${"UTC"})`;
}

describe.skipIf(!client)("free weekly track store", () => {
  beforeEach(async () => {
    await clean();
    for (const a of ALL) await client!`insert into users (address) values (${a})`;
    const [p] = await client!`insert into players default values returning id`;
    playerIds.push(p.id);
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${A}, 42220, ${p.id}, true), (${A2}, 42220, ${p.id}, false)`;
    await client!`insert into challenges (id, title_en, title_es, badge_ids, token, entry_amount,
        seed_amount, winners, opens_at, entry_closes_at, closes_at, draw_block, missions)
      values (${ID}, 'Test', 'Prueba', '{}', '0x0000000000000000000000000000000000000001', 1, 0, 10,
        ${OPENS}, ${CLOSES}, ${CLOSES}, 1, ${client!.json([{ kind: "days", count: 3, minBlocks: 10 }])})`;
  });
  afterAll(async () => {
    await clean();
    await client!.end();
  });

  it("counts a player across linked wallets, once a week, after review", async () => {
    const { db } = await import("@/lib/db");
    const { completersOf, freeWeeksOf, writeWeek } = await import("./store");
    const { challenges } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    // Three days over two linked wallets: done. B plays one day: not done.
    await run(A, 0, 12);
    await run(A2, 1, 10);
    await run(A, 3, 40);
    await run(B, 2, 500);
    const [c] = await db.select().from(challenges).where(eq(challenges.id, ID));
    const done = await completersOf(db, c, async () => []);
    expect(done.map((p) => p.key)).toEqual([playerIds[0]]);
    expect(done[0].wallets.sort()).toEqual([A, A2]);

    await writeWeek(db, ID, done);
    expect(await freeWeeksOf(db, [A2], false)).toBe(1);
    expect(await freeWeeksOf(db, [A2], true)).toBe(0);
    await client!`update free_track_weeks set reviewed_at = now() where challenge_id = ${ID}`;
    expect(await freeWeeksOf(db, [A], true)).toBe(1);
    expect(await freeWeeksOf(db, [B], true)).toBe(0);
    // An excluded completer does not count.
    await client!`update free_track_completions set excluded = true where challenge_id = ${ID}`;
    expect(await freeWeeksOf(db, [A], true)).toBe(0);
  });
});
