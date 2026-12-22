import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { flightSnapshots, runs, users } from "@/lib/db/schema";
import { trimFlightData } from "@/lib/runs/flightRetention";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/runs/flightRetention.db.test.ts
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const PLAYER = "0x00000000000000000000000000000000000f2048";
const OLD = "00000000-0000-4000-8000-00000000f248";
const FRESH = "00000000-0000-4000-8000-00000000f249";
const NOW = new Date("2026-12-22T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const proof = {
  hex: "aaaaaa",
  callsign: "THA950",
  by: "bookend",
  origin: { lat: 6.1645, lon: -75.4231, at: hoursAgo(50).toISOString() },
  dest: { lat: 4.7016, lon: -74.1469, at: hoursAgo(49).toISOString() },
};

describe.skipIf(!db)("flight data retention (database, 48 h Privacy promise)", () => {
  beforeEach(async () => {
    await db!.delete(flightSnapshots).where(inArray(flightSnapshots.runId, [OLD, FRESH]));
    await db!.delete(runs).where(inArray(runs.id, [OLD, FRESH]));
    await db!.insert(users).values({ address: PLAYER }).onConflictDoNothing();
    await db!.insert(runs).values([
      { id: OLD, userAddress: PLAYER, startedAt: hoursAgo(51), lastClaimAt: hoursAgo(49), flightProof: proof },
      { id: FRESH, userAddress: PLAYER, startedAt: hoursAgo(3), lastClaimAt: hoursAgo(1), flightProof: proof },
    ]);
    const snap = { lat: 6.1645, lon: -75.4231, source: "fake", aircraft: [] };
    await db!.insert(flightSnapshots).values([
      { ...snap, runId: OLD, at: hoursAgo(50) },
      { ...snap, runId: FRESH, at: hoursAgo(2) },
    ]);
  });
  afterAll(async () => {
    if (db) {
      await db.delete(flightSnapshots).where(inArray(flightSnapshots.runId, [OLD, FRESH]));
      await db.delete(runs).where(inArray(runs.id, [OLD, FRESH]));
    }
    await client?.end();
  });

  it("drops aircraft and positions after 48 h, keeps that the run was proved", async () => {
    expect(await trimFlightData(db!, NOW)).toEqual({ snapshots: 1, proofs: 1 });
    const [old] = await db!.select({ p: runs.flightProof }).from(runs).where(eq(runs.id, OLD));
    expect(old.p).toEqual({ by: "bookend", trimmed: true });
    const [fresh] = await db!.select({ p: runs.flightProof }).from(runs).where(eq(runs.id, FRESH));
    expect(fresh.p).toEqual(proof);
    const left = await db!.select({ runId: flightSnapshots.runId }).from(flightSnapshots).where(inArray(flightSnapshots.runId, [OLD, FRESH]));
    expect(left).toEqual([{ runId: FRESH }]);
  });

  it("is idempotent", async () => {
    await trimFlightData(db!, NOW);
    expect(await trimFlightData(db!, NOW)).toEqual({ snapshots: 0, proofs: 0 });
  });
});
