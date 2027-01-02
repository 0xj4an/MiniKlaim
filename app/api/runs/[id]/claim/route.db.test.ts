import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { cellToParent, latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { challenges, hexActions, hexes, runs, users } from "@/lib/db/schema";
import { hashRunToken, RUN_TOKEN_HEADER } from "@/lib/onchain/sponsorRules";
import { closeIdleRuns } from "@/lib/runs/autoClose";
import { idleGapCap } from "@/lib/runs/lateClaims";

// The whole claim route against a disposable database with the migrations
// applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run "app/api/runs/[id]/claim/route.db.test.ts"
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000c1a1a";
const RUN = "c1a1c1a1-0000-0000-0000-000000000001";
const TOKEN = "test-run-token";
// A straight road in Mumbai, one block per ~17 m.
const road = Array.from({ length: 700 }, (_, i) =>
  latLngToCell(19.06, 72.83 + i * 0.00017, 12),
).filter((h, i, a) => a.indexOf(h) === i);

type Row = { h3: string; rejected?: { reason: string; detail?: string }; action?: string };
let POST: (
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;

const send = (items: Array<{ h3: string; ageMs?: number }>) =>
  POST(
    new Request(`http://test/api/runs/${RUN}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [RUN_TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ hexes: items }),
    }),
    { params: Promise.resolve({ id: RUN }) },
  );

const claim = async (items: Array<{ h3: string; ageMs?: number }>) => {
  const res = await POST(
    new Request(`http://test/api/runs/${RUN}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [RUN_TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ hexes: items }),
    }),
    { params: Promise.resolve({ id: RUN }) },
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { results: Row[] }).results;
};

describe.skipIf(!db)("POST /api/runs/:id/claim (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.NEXT_PUBLIC_HEX_STRENGTH = "on";
    ({ POST } = await import("./route"));
  });

  beforeEach(async () => {
    await db!.delete(hexActions).where(eq(hexActions.playerKey, A));
    await db!.delete(hexes).where(inArray(hexes.h3Id, road));
    await db!.delete(runs).where(eq(runs.id, RUN));
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
  });

  afterAll(async () => {
    await db!.delete(hexActions).where(eq(hexActions.playerKey, A));
    await db!.delete(hexes).where(inArray(hexes.h3Id, road));
    await db!.delete(runs).where(eq(runs.id, RUN));
    await client!.end();
  });

  it("refuses a res-9 cell and a junk id, writes neither, and keeps the real blocks", async () => {
    await db!.insert(runs).values({
      id: RUN,
      claimTokenHash: hashRunToken(TOKEN),
      userAddress: A,
      startedAt: new Date(Date.now() - 60_000),
      declaredMode: "foot",
    });
    const big = cellToParent(road[0], 9);
    const results = await claim([
      { h3: big, ageMs: 2_000 },
      { h3: "not-a-cell", ageMs: 2_000 },
      { h3: road[0], ageMs: 1_000 },
      { h3: road[1], ageMs: 900 },
    ]);
    const byId = new Map(results.map((r) => [r.h3, r]));
    expect(byId.get(big)?.rejected?.reason).toBe("invalid-h3");
    expect(byId.get("not-a-cell")?.rejected?.reason).toBe("invalid-h3");
    expect(byId.get(road[0])?.rejected).toBeUndefined();
    expect(byId.get(road[1])?.rejected).toBeUndefined();
    const written = await db!.select({ h3: hexes.h3Id }).from(hexes).where(inArray(hexes.h3Id, [big, "not-a-cell"]));
    expect(written).toEqual([]);
    const kept = await db!.select({ h3: hexes.h3Id }).from(hexes).where(inArray(hexes.h3Id, road.slice(0, 2)));
    expect(kept.length).toBe(2);
    await db!.delete(hexActions).where(inArray(hexActions.h3Id, [big, "not-a-cell"]));
  });

  it("keeps every block of a drive uploaded late, 100 at a time", async () => {
    // Eight minutes on the road with no signal, then three uploads in a row.
    const secPerBlock = 1.6;
    const blocks = road.slice(0, 300);
    const started = new Date(Date.now() - blocks.length * secPerBlock * 1000 - 5_000);
    await db!.insert(runs).values({ id: RUN, userAddress: A, claimTokenHash: hashRunToken(TOKEN), startedAt: started, declaredMode: "car" });
    let rejected = 0;
    for (let b = 0; b < 3; b++) {
      const now = Date.now();
      const results = await claim(
        blocks.slice(b * 100, b * 100 + 100).map((h3, i) => ({
          h3,
          ageMs: now - (started.getTime() + (b * 100 + i + 1) * secPerBlock * 1000),
        })),
      );
      rejected += results.filter((r) => r.rejected).length;
    }
    expect(rejected).toBe(0);
    const owned = await db!.select({ h3: hexes.h3Id }).from(hexes).where(inArray(hexes.h3Id, blocks));
    expect(owned.length).toBe(300);
  });

  it("the same uploads without ages still lose blocks, as old clients do", async () => {
    const blocks = road.slice(0, 300);
    await db!.insert(runs).values({
      id: RUN,
      claimTokenHash: hashRunToken(TOKEN),
      userAddress: A,
      startedAt: new Date(Date.now() - 485_000),
      declaredMode: "car",
    });
    let rejected = 0;
    for (let b = 0; b < 3; b++) {
      const results = await claim(blocks.slice(b * 100, b * 100 + 100).map((h3) => ({ h3 })));
      rejected += results.filter((r) => r.rejected).length;
    }
    expect(rejected).toBeGreaterThan(0);
  });

  it("a batch sent twice does not pull the run back or fail what follows", async () => {
    await db!.insert(runs).values({
      id: RUN,
      claimTokenHash: hashRunToken(TOKEN),
      userAddress: A,
      startedAt: new Date(Date.now() - 120_000),
      declaredMode: "car",
    });
    const first = road.slice(0, 60).map((h3) => ({ h3, ageMs: 1_000 }));
    expect((await claim(first)).filter((r) => r.rejected).length).toBe(0);
    // The answer was lost: the phone sends the same blocks again.
    const again = await claim(first);
    expect(again.filter((r) => r.rejected).length).toBe(0);
    expect(again.every((r) => r.action === "repeat")).toBe(true);
    const [run] = await db!.select({ lastH3: runs.lastH3 }).from(runs).where(eq(runs.id, RUN));
    expect(run.lastH3).toBe(road[59]);
    // And the next blocks down the road still count.
    const next = await claim(road.slice(60, 63).map((h3) => ({ h3, ageMs: 0 })));
    expect(next.filter((r) => r.rejected).length).toBe(0);
  });
  describe("every mode has a ceiling and the first batch is measured (B024)", () => {
    const start = async (mode: string, startedMsAgo: number) =>
      db!.insert(runs).values({
        id: RUN,
        claimTokenHash: hashRunToken(TOKEN),
        userAddress: A,
        startedAt: new Date(Date.now() - startedMsAgo),
        declaredMode: mode,
      });
    // Blocks crossed one every `secPerBlock`, the last `lastMsAgo` ago.
    const timed = (blocks: string[], secPerBlock: number, lastMsAgo: number) => {
      const now = Date.now();
      return blocks.map((h3, i) => ({ h3, ageMs: lastMsAgo + (blocks.length - 1 - i) * secPerBlock * 1000 + (now - Date.now()) }));
    };

    it("a run that sat 10 min before its first block keeps a car's first batch", async () => {
      // Started indoors; 60 blocks at about 60 km/h once on the road.
      await start("car", 11 * 60_000);
      const got = await claim(timed(road.slice(0, 60), 1.05, 1_000));
      expect(got.filter((r) => r.rejected).length).toBe(0);
    });

    it("a first batch on foot at car speed is not captured", async () => {
      // 1 km in the 20 s since the start, declared on foot.
      await start("foot", 20_000);
      const got = await claim(timed(road.slice(0, 56), 0.33, 500));
      expect(got.filter((r) => r.rejected).length).toBe(56);
      const owned = await db!.select().from(hexes).where(inArray(hexes.h3Id, road.slice(0, 56)));
      expect(owned.length).toBe(0);
    });

    it("a first batch further than a plane goes since the start is in the air", async () => {
      // 1.4 km in the 6 s since the start, declared moto.
      await start("moto", 6_500);
      const got = await claim(timed(road.slice(0, 80), 0.075, 200));
      expect(got.filter((r) => r.rejected?.reason === "in-flight").length).toBeGreaterThan(70);
    });

    it("an honest fast train keeps every block (0x2bba6b..., 17 Dec, up to 237)", async () => {
      // About 230 km/h on a straight track, four uploads of 90 blocks.
      const secPerBlock = 17.9 / (230 / 3.6);
      const blocks = road.slice(0, 360);
      await start("train", Math.round(blocks.length * secPerBlock * 1000) + 5_000);
      let rejected = 0;
      for (let b = 0; b < 4; b++) {
        const part = blocks.slice(b * 90, b * 90 + 90);
        const lastMsAgo = Math.round((blocks.length - 1 - (b * 90 + 89)) * secPerBlock * 1000);
        rejected += (await claim(timed(part, secPerBlock, lastMsAgo))).filter((r) => r.rejected).length;
      }
      expect(rejected).toBe(0);
    });
  });

  it("refuses blocks from a caller without the run's token", async () => {
    await db!.insert(runs).values({
      id: RUN,
      claimTokenHash: hashRunToken(TOKEN),
      userAddress: A,
      startedAt: new Date(Date.now() - 60_000),
    });
    for (const headers of [{}, { [RUN_TOKEN_HEADER]: "someone-else" }]) {
      const res = await POST(
        new Request(`http://test/api/runs/${RUN}/claim`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({ hexes: [{ h3: road[0] }] }),
        }),
        { params: Promise.resolve({ id: RUN }) },
      );
      expect(res.status).toBe(403);
    }
    const owned = await db!.select().from(hexes).where(inArray(hexes.h3Id, road));
    expect(owned.length).toBe(0);
  });

  describe("late blocks on an ended run", () => {
    const CH = "b034-late-test";
    const minAgo = (m: number) => new Date(Date.now() - m * 60_000);
    const results = async (res: Response) => ((await res.json()) as { results: Row[] }).results;
    const theRun = async () => (await db!.select().from(runs).where(eq(runs.id, RUN)))[0];

    beforeEach(async () => {
      await db!.delete(challenges).where(eq(challenges.id, CH));
    });
    afterAll(async () => {
      await db!.delete(challenges).where(eq(challenges.id, CH));
    });

    // Ten blocks down the road on foot, then the run ended.
    async function ended(opts: { endMin: number; lastMin?: number; allowance?: number | null; autoClosedMin?: number }) {
      const last = opts.lastMin ?? opts.endMin;
      const autoClosedAt = opts.autoClosedMin === undefined ? null : minAgo(opts.autoClosedMin);
      // A run the server closed carries the idle-gap cap stamped at the close.
      const stamped = autoClosedAt
        ? idleGapCap({ autoClosedAt, lastClaimAt: minAgo(last), startedAt: minAgo(last + 10), declaredMode: "foot" })
        : 50;
      await db!.insert(runs).values({
        id: RUN,
        claimTokenHash: hashRunToken(TOKEN),
        userAddress: A,
        startedAt: minAgo(last + 10),
        declaredMode: "foot",
        lastH3: road[9],
        lastClaimAt: minAgo(last),
        endedAt: minAgo(opts.endMin),
        autoClosedAt,
        lateAllowance: opts.allowance === undefined ? stamped : opts.allowance,
      });
    }
    // Blocks 10..10+n crossed on foot from the last claim, the newest at `newestMin` ago.
    const walk = (n: number, newestMin: number) =>
      road.slice(10, 10 + n).map((h3, i) => ({ h3, ageMs: (newestMin + (n - 1 - i) * 0.05) * 60_000 }));

    it("takes a finished run's queue, unminted, and counts it as late", async () => {
      await ended({ endMin: 30, lastMin: 31 });
      const { endedAt } = await theRun();
      const res = await send(walk(10, 30));
      expect(res.status).toBe(200);
      expect((await results(res)).filter((r) => r.rejected).length).toBe(0);
      const owned = await db!
        .select({ mintedAt: hexes.mintedAt })
        .from(hexes)
        .where(inArray(hexes.h3Id, road.slice(10, 20)));
      expect(owned.length).toBe(10);
      expect(owned.every((h) => h.mintedAt === null)).toBe(true);
      const r = await theRun();
      expect(r.lateClaims).toBe(10);
      expect(r.hexesClaimed).toBe(10);
      expect(r.lastH3).toBe(road[19]);
      // The end does not move, so no challenge boundary moves with it.
      expect(r.endedAt!.getTime()).toBe(endedAt.getTime());
    });

    it("stops at the declared queue size", async () => {
      await ended({ endMin: 30, lastMin: 31, allowance: 4 });
      const got = await results(await send(walk(10, 30)));
      expect(got.filter((r) => r.rejected?.reason === "late-cap").length).toBe(6);
      expect((await theRun()).lateClaims).toBe(4);
      const again = await send(walk(10, 30).slice(4));
      expect(again.status).toBe(410);
    });

    it("refuses, block by block, blocks crossed more than 2 min after the end", async () => {
      await ended({ endMin: 30, lastMin: 31 });
      const res = await send(walk(5, 20));
      expect(res.status).toBe(200);
      const got = await results(res);
      expect(got.map((r) => r.rejected)).toEqual(Array(5).fill({ reason: "late-crossing", detail: "after-limit" }));
      expect((await theRun()).lateClaims).toBe(0);
      expect((await theRun()).lateRefused).toBe(5);
    });

    it("a resent batch overlapping blocks that landed still lands its new blocks", async () => {
      // The answer to the first batch was lost; the phone sends again from
      // block 15, with five blocks it crossed after.
      await ended({ endMin: 30, lastMin: 31 });
      const t0 = Date.now();
      const crossedAt = road.slice(10, 25).map((h3, i) => ({ h3, t: t0 - (30.7 - i * 0.05) * 60_000 }));
      const at = (rows: typeof crossedAt) => {
        const now = Date.now();
        return rows.map(({ h3, t }) => ({ h3, ageMs: now - t }));
      };
      const first = await send(at(crossedAt.slice(0, 10)));
      expect((await results(first)).filter((r) => r.rejected).length).toBe(0);
      const again = await send(at(crossedAt.slice(5, 15)));
      expect(again.status).toBe(200);
      const got = await results(again);
      const refused = got.filter((r) => r.rejected?.reason === "late-crossing");
      expect(refused.map((r) => r.h3).sort()).toEqual(road.slice(15, 20).sort());
      expect(refused.every((r) => r.rejected?.detail === "before-last")).toBe(true);
      expect(got.filter((r) => r.rejected && r.rejected.reason !== "late-crossing")).toEqual([]);
      expect((await theRun()).lateRefused).toBe(5);
      const landed = await db!
        .select({ owner: hexes.ownerAddress })
        .from(hexes)
        .where(inArray(hexes.h3Id, road.slice(20, 25)));
      expect(landed.length).toBe(5);
      const r = await theRun();
      expect(r.lastH3).toBe(road[24]);
      expect(r.hexesClaimed).toBe(15);
      expect(r.lateClaims).toBe(15);
    });

    it("gives back the cap a refused block took, so the retry lands", async () => {
      await ended({ endMin: 30, lastMin: 30.1, allowance: 4 });
      // Five km away on foot six seconds after the last block: the guard refuses it.
      const far = await results(await send([{ h3: road[300], ageMs: 30 * 60_000 }]));
      expect(far[0].rejected).toBeTruthy();
      expect((await theRun()).lateClaims).toBe(0);
      const got = await results(await send(walk(4, 29.5)));
      expect(got.filter((r) => r.rejected)).toEqual([]);
      expect((await theRun()).lateClaims).toBe(4);
    });

    it("two late batches sent at once cannot overshoot the cap", async () => {
      await ended({ endMin: 30, lastMin: 31, allowance: 10 });
      const answers = await Promise.all([send(walk(10, 30)), send(walk(10, 30))]);
      // The batch that comes second finds the cap spent: either a 410, or
      // a 200 whose every row is late-cap if it read the run first.
      let taken = 0;
      for (const res of answers) {
        if (res.status === 410) continue;
        expect(res.status).toBe(200);
        taken += (await results(res)).filter((r) => r.rejected?.reason !== "late-cap").length;
      }
      expect(taken).toBe(10);
      expect((await theRun()).lateClaims).toBe(10);
    });

    it("still runs the movement guard from the run's last block", async () => {
      await ended({ endMin: 30, lastMin: 30.1 });
      // Five km away five seconds after the last block, on foot.
      const got = await results(await send([{ h3: road[300], ageMs: 30 * 60_000 }]));
      expect(got[0].rejected).toBeTruthy();
    });

    it("410 once the window has passed or with no declared queue", async () => {
      await ended({ endMin: 370 });
      expect((await send(walk(2, 370))).status).toBe(410);
      await db!.delete(runs).where(eq(runs.id, RUN));
      await ended({ endMin: 30, lastMin: 31, allowance: null });
      expect((await send(walk(2, 30))).status).toBe(410);
    });

    it("an auto-closed run takes what the phone crossed while it was quiet", async () => {
      await ended({ endMin: 150, lastMin: 150, autoClosedMin: 20 });
      const res = await send(walk(10, 140));
      expect(res.status).toBe(200);
      expect((await results(res)).filter((r) => r.rejected).length).toBe(0);
      expect((await theRun()).lateClaims).toBe(10);
      expect((await theRun()).lateRefused).toBe(0);
    });

    it("an auto-closed run refuses blocks crossed after the close or before its last block", async () => {
      await ended({ endMin: 150, lastMin: 150, autoClosedMin: 20 });
      const after = await results(await send(walk(3, 19)));
      expect(after.map((r) => r.rejected?.detail)).toEqual(["after-limit", "after-limit", "after-limit"]);
      const before = await results(await send([{ h3: road[10], ageMs: 151 * 60_000 }]));
      expect(before[0].rejected).toEqual({ reason: "late-crossing", detail: "before-last" });
      expect((await theRun()).lateClaims).toBe(0);
      expect((await theRun()).lateRefused).toBe(4);
      await db!.delete(runs).where(eq(runs.id, RUN));
      await ended({ endMin: 150, lastMin: 150, autoClosedMin: 370 });
      expect((await send(walk(3, 360))).status).toBe(410);
    });

    it("an auto-closed run caps at the idle gap times the mode ceiling", async () => {
      // One minute idle on foot at 25 km/h: about 25 blocks.
      await ended({ endMin: 30, lastMin: 30, autoClosedMin: 29 });
      const got = await results(await send(walk(40, 29.2).map((b, i) => ({ ...b, ageMs: (29.9 - i * 0.015) * 60_000 }))));
      expect(got.filter((r) => r.rejected?.reason === "late-cap").length).toBe(40 - 25);
      expect((await theRun()).lateClaims).toBe(25);
    });

    it("an auto-closed run drains a 2 h walking queue in 10 batches, every block landing", async () => {
      // On foot, last block 150 min ago, then the phone lost the network and
      // the server closed the run for being idle.
      const lastAt = minAgo(150);
      await db!.insert(runs).values({
        id: RUN,
        claimTokenHash: hashRunToken(TOKEN),
        userAddress: A,
        startedAt: minAgo(160),
        declaredMode: "foot",
        lastH3: road[9],
        lastClaimAt: lastAt,
      });
      const closedAt = new Date();
      expect((await closeIdleRuns(db!, { idleHours: 2, userAddress: A, now: closedAt })).length).toBe(1);
      // 590 blocks walked at about 4.3 km/h, the last one 2 min before the close.
      const N = 590;
      const firstT = lastAt.getTime() + 60_000;
      const lastT = closedAt.getTime() - 2 * 60_000;
      const queue = road.slice(10, 10 + N).map((h3, i) => ({ h3, t: firstT + ((lastT - firstT) * i) / (N - 1) }));
      expect(queue.length).toBe(N);
      for (let b = 0; b < 10; b++) {
        const batch = queue.slice(b * 59, (b + 1) * 59);
        const now = Date.now();
        const res = await send(batch.map(({ h3, t }) => ({ h3, ageMs: now - t })));
        expect(res.status).toBe(200);
        expect((await results(res)).filter((r) => r.rejected).length).toBe(0);
      }
      const r = await theRun();
      expect(r.lateClaims).toBe(N);
      expect(r.hexesClaimed).toBe(N);
      expect(r.lastH3).toBe(road[10 + N - 1]);
    });

    it("blocks landing after a challenge closed do not change it", async () => {
      await ended({ endMin: 30, lastMin: 31 });
      await db!.insert(challenges).values({
        id: CH,
        titleEn: "late test",
        titleEs: "late test",
        badgeIds: [],
        token: "0x0000000000000000000000000000000000000000",
        entryAmount: "0",
        seedAmount: "0",
        winners: 1,
        opensAt: minAgo(600),
        entryClosesAt: minAgo(300),
        closesAt: minAgo(5),
        drawBlock: 0,
      });
      expect((await send(walk(10, 30))).status).toBe(200);
      const r = await theRun();
      expect(r.hexesClaimed).toBe(10);
      expect(r.lateAfterClose).toBe(10);
    });
  });
});
