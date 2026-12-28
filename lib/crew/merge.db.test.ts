import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/crew/merge
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const WEEK = "2033-01-03";
const OTHER = "2033-01-10";

describe.skipIf(!url)("crew ties survive a wallet link (one player, many wallets)", () => {
  const made: string[] = [];
  async function player(referredBy: string | null = null, src: string | null = null) {
    const [{ id }] = await client!`insert into players (referred_by_player, referred_at, referred_src)
      values (${referredBy}, ${referredBy ? new Date("2033-01-02T10:00:00Z") : null}, ${src})
      returning id::text as id`;
    made.push(id);
    return id as string;
  }
  async function cleanup() {
    await client!`delete from crew_weeks where week_start in (${WEEK}, ${OTHER})`;
    if (made.length) {
      await client!`update players set referred_by_player = null where id in ${client!(made)}`;
      await client!`delete from players where id in ${client!(made)}`;
    }
  }
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await client!`insert into crew_weeks (week_start) values (${WEEK}), (${OTHER})`;
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      await client.end();
    }
  });

  it("moves recruits, the invite and frozen weeks to the kept player", async () => {
    const recruiter = await player();
    const old = await player(recruiter, "wa");
    const kept = await player();
    const friendA = await player(old, "x");
    const friendB = await player(old, "copy");
    await client!`insert into crew_weekly (week_start, recruiter_player, score, size, counted)
      values (${WEEK}, ${old}, 30, 2, 1), (${OTHER}, ${old}, 10, 2, 0), (${OTHER}, ${kept}, 5, 1, 0)`;

    const { db } = await import("@/lib/db");
    const { mergeCrewInto } = await import("./merge");
    const result = await db.transaction(async (tx) => {
      const r = await mergeCrewInto(tx, old, kept);
      await tx.execute(
        (await import("drizzle-orm")).sql`DELETE FROM players WHERE id::text = ${old}`,
      );
      return r;
    });
    expect(result).toEqual({ recruits: 2, invite: true, weeks: 1 });

    const friends = await client!`select referred_by_player::text as by from players
      where id in (${friendA}, ${friendB})`;
    expect(friends.map((f) => f.by)).toEqual([kept, kept]);
    const [k] = await client!`select referred_by_player::text as by, referred_src from players where id = ${kept}`;
    expect(k).toEqual({ by: recruiter, referred_src: "wa" });
    const weeks = await client!`select week_start::text as week, score from crew_weekly
      where recruiter_player = ${kept} order by week_start`;
    // The kept player's own week stays; the old half's other week moved over.
    expect(weeks).toEqual([
      { week: WEEK, score: 30 },
      { week: OTHER, score: 5 },
    ]);
  });

  it("drops an invite between the two halves and never makes a loop", async () => {
    const { db } = await import("@/lib/db");
    const { mergeCrewInto } = await import("./merge");

    // The kept half was invited by the old half: that invite goes away.
    const old = await player();
    const kept = await player(old, "wa");
    await mergeCrewInto(db, old, kept);
    const [k] = await client!`select referred_by_player from players where id = ${kept}`;
    expect(k.referred_by_player).toBeNull();

    // The old half was invited by someone the kept half brought: not copied.
    const kept2 = await player();
    const friend = await player(kept2, "x");
    const old2 = await player(friend, "wa");
    const r = await mergeCrewInto(db, old2, kept2);
    expect(r.invite).toBe(false);
    const [k2] = await client!`select referred_by_player from players where id = ${kept2}`;
    expect(k2.referred_by_player).toBeNull();

    // The old half recruited the one who invited the kept half: that recruit
    // leaves the crew instead of making a loop, and the kept invite stays.
    const old4 = await player();
    const y = await player(old4, "wa");
    const kept4 = await player(y, "x");
    const r4 = await mergeCrewInto(db, old4, kept4);
    expect(r4.recruits).toBe(0);
    const [yy] = await client!`select referred_by_player from players where id = ${y}`;
    expect(yy.referred_by_player).toBeNull();
    const [k4] = await client!`select referred_by_player::text as by from players where id = ${kept4}`;
    expect(k4.by).toBe(y);

    // A kept half with its own invite keeps it.
    const a = await player();
    const b = await player();
    const old3 = await player(a, "wa");
    const kept3 = await player(b, "x");
    expect((await mergeCrewInto(db, old3, kept3)).invite).toBe(false);
    const [k3] = await client!`select referred_by_player::text as by from players where id = ${kept3}`;
    expect(k3.by).toBe(b);
  });
});
