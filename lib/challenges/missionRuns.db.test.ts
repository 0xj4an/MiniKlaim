import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/challenges/missionRuns.db.test.ts
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const A = "0x00000000000000000000000000000000000e9a01";
const A2 = "0x00000000000000000000000000000000000e9a02";
const B = "0x00000000000000000000000000000000000e9a03";
const NONE = "0x00000000000000000000000000000000000e9a04";
const ALL = [A, A2, B, NONE];
const OPENS = new Date("2031-03-03T00:00:00Z");
const CLOSES = new Date("2031-03-10T00:00:00Z");
const c = { opensAt: OPENS, closesAt: CLOSES };
const at = (d: number, h = 12) => new Date(OPENS.getTime() + d * 86_400_000 + h * 3_600_000);

async function run(addr: string, start: Date, end: Date | null, blocks: number) {
  await client!`insert into runs (user_address, started_at, ended_at, hexes_claimed, time_zone)
    values (${addr}, ${start}, ${end}, ${blocks}, ${"UTC"})`;
}

describe.skipIf(!client)("missionRunsByWallet", () => {
  beforeEach(async () => {
    await client!`delete from runs where user_address = any(${ALL})`;
    for (const a of ALL) await client!`insert into users (address) values (${a}) on conflict do nothing`;
    await run(A, at(0), at(0, 13), 12);
    await run(A2, at(1), at(1, 13), 5);
    await run(B, at(2), at(2, 13), 30);
    await run(B, at(-1), at(-1, 13), 99); // before the open
    await run(B, at(6, 23), at(7, 2), 99); // ends after the close
    await run(A, at(3), null, 99); // still open
  });
  afterAll(async () => {
    if (client) {
      await client`delete from runs where user_address = any(${ALL})`;
      await client`delete from users where address = any(${ALL})`;
      await client.end();
    }
  });

  it("gives each wallet the same runs missionRunsOf gives it alone, in one query", async () => {
    const { db } = await import("@/lib/db");
    const { missionRunsByWallet, missionRunsOf } = await import("./missionRuns");
    const by = await missionRunsByWallet(db, [A, A2.toUpperCase().replace("0X", "0x"), B, NONE], c);
    for (const w of [A, A2, B]) {
      expect(by.get(w)).toEqual(await missionRunsOf(db, [w], c));
    }
    expect(by.get(A)!.map((r) => r.blocks)).toEqual([12]);
    expect(by.get(B)!.map((r) => r.blocks)).toEqual([30]);
    expect(by.has(NONE)).toBe(false);
    expect((await missionRunsOf(db, [A, A2], c)).map((r) => r.blocks).sort()).toEqual([12, 5].sort());
  });
});
