import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runs, users } from "@/lib/db/schema";
import { ACTIVE_IDLE_HOURS, ORPHAN_IDLE_HOURS, closeIdleRuns } from "@/lib/runs/autoClose";
import { LATE_MAX_BLOCKS, idleGapCap } from "@/lib/runs/lateClaims";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/runs/autoClose
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0340";
const B = "0x00000000000000000000000000000000000b0341";
const NOW = new Date("2026-12-21T20:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const ID = (n: number) => `b0340000-0000-4000-8000-00000000000${n}`;
const IDS = [1, 2, 3, 4, 5].map(ID);

async function run(n: number, startedH: number, lastClaimH: number | null, user = A, declaredMode: string | null = null) {
  await db!.insert(runs).values({
    id: ID(n),
    userAddress: user,
    declaredMode,
    startedAt: hoursAgo(startedH),
    lastClaimAt: lastClaimH === null ? null : hoursAgo(lastClaimH),
  });
}
const get = async (n: number) =>
  (await db!.select().from(runs).where(eq(runs.id, ID(n))))[0];

describe.skipIf(!db)("closeIdleRuns (database)", () => {
  beforeEach(async () => {
    await db!.delete(runs).where(inArray(runs.id, IDS));
    await db!.insert(users).values([{ address: A }, { address: B }]).onConflictDoNothing();
  });
  afterAll(async () => {
    if (db) await db.delete(runs).where(inArray(runs.id, IDS));
    await client?.end();
  });

  it("keeps a long run that is still capturing open past 2 h", async () => {
    await run(1, 5, 0.5);
    expect(await closeIdleRuns(db!, { idleHours: ACTIVE_IDLE_HOURS, userAddress: A, now: NOW })).toEqual([]);
    expect((await get(1)).endedAt).toBeNull();
  });

  it("closes after 2 h idle at the last block", async () => {
    await run(1, 5, 2.5);
    await run(2, 3, null);
    const closed = await closeIdleRuns(db!, { idleHours: ACTIVE_IDLE_HOURS, userAddress: A, now: NOW });
    expect(closed.map((r) => r.id).sort()).toEqual([ID(1), ID(2)]);
    const one = await get(1);
    expect(one.endedAt?.getTime()).toBe(hoursAgo(2.5).getTime());
    expect(one.autoClosedAt?.getTime()).toBe(NOW.getTime());
    // Never captured: ends 2 h after the start.
    expect((await get(2)).endedAt?.getTime()).toBe(hoursAgo(1).getTime());
  });

  it("only touches the given player's runs, and never an ended one", async () => {
    await run(1, 5, 3, B);
    await db!.insert(runs).values({ id: ID(3), userAddress: A, startedAt: hoursAgo(9), endedAt: hoursAgo(8) });
    expect(await closeIdleRuns(db!, { idleHours: ACTIVE_IDLE_HOURS, userAddress: A, now: NOW })).toEqual([]);
    expect((await get(1)).endedAt).toBeNull();
    expect((await get(3)).endedAt?.getTime()).toBe(hoursAgo(8).getTime());
  });

  it("the orphan job goes by activity: a 10 h run with a block 3 h ago stays open", async () => {
    await run(1, 10, 3);
    await run(2, 10, 7);
    await run(3, 7, null, B);
    const closed = await closeIdleRuns(db!, { idleHours: ORPHAN_IDLE_HOURS, now: NOW });
    expect(closed.map((r) => r.id).sort()).toEqual([ID(2), ID(3)]);
    expect((await get(1)).endedAt).toBeNull();
    expect((await get(2)).endedAt?.getTime()).toBe(hoursAgo(7).getTime());
    expect((await get(3)).endedAt?.getTime()).toBe(hoursAgo(1).getTime());
  });

  it("stamps the late-block cap once, at the close, from the idle gap and the mode", async () => {
    await run(1, 5, 2.2, A, "foot");
    await run(2, 3, null, A, "plane");
    await closeIdleRuns(db!, { idleHours: ACTIVE_IDLE_HOURS, userAddress: A, now: NOW });
    const one = await get(1);
    // 2.2 h idle at 25 km/h, one block per 17 m.
    expect(one.lateAllowance).toBe(Math.ceil((2.2 * 25 * 1000) / 17));
    expect(one.lateAllowance).toBe(
      idleGapCap({ autoClosedAt: NOW, lastClaimAt: hoursAgo(2.2), startedAt: hoursAgo(5), declaredMode: "foot" }),
    );
    expect((await get(2)).lateAllowance).toBe(LATE_MAX_BLOCKS);
  });

  it("labels the move mode of a run it closes, as the finish route would (B085)", async () => {
    await run(1, 5, 2.5, A, "bike");
    await run(2, 5, 2.5, A, "bike");
    await run(3, 3, null, A, "foot");
    // 2.5 h from start to last block: 10 km is 4 km/h, 187.5 km is 75 km/h.
    await db!.update(runs).set({ serverDistanceMeters: 10_000, maxSustainedKmh: 20 }).where(eq(runs.id, ID(1)));
    await db!.update(runs).set({ serverDistanceMeters: 187_500, maxSustainedKmh: 75 }).where(eq(runs.id, ID(2)));
    await closeIdleRuns(db!, { idleHours: ACTIVE_IDLE_HOURS, userAddress: A, now: NOW });
    expect((await get(1)).moveMode).toBe("bike");
    // Declared bike over the bike ceiling: labelled by its speed.
    expect((await get(2)).moveMode).toBe("car");
    // No distance: too short to call a trip, but the declared mode stands.
    expect((await get(3)).moveMode).toBe("foot");
  });
});
