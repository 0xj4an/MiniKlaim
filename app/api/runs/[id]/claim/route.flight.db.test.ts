import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { flightSnapshots, hexActions, hexes, runs, users } from "@/lib/db/schema";
import { hashRunToken, RUN_TOKEN_HEADER } from "@/lib/onchain/sponsorRules";
import type { Aircraft } from "@/lib/runs/flightSources";
import { resetFlightCache } from "@/lib/runs/flightCheck";

// Declared plane runs through the whole claim route, with a fake sky:
// TEST_DATABASE_URL=postgresql://... npx vitest run "app/api/runs/[id]/claim/route.flight"
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const sky = vi.hoisted(() => ({ near: [] as unknown[] | null }));
vi.mock("@/lib/runs/flightSources", async (orig) => {
  const real = await orig<typeof import("@/lib/runs/flightSources")>();
  return {
    ...real,
    FLIGHT_SOURCES: [
      {
        name: "fake",
        enabled: () => true,
        point: async () => sky.near,
        byHex: async () => (sky.near === null ? undefined : null),
      },
    ],
  };
});

const A = "0x00000000000000000000000000000000000f1167";
const RUN = "f1167000-0000-4000-8000-000000000001";
const TOKEN = "test-flight-token";
// Westward over the sea off Mumbai: one block every ~2 km.
const line = Array.from({ length: 8 }, (_, i) => latLngToCell(19.0, 72.5 - i * 0.02, 12));
const START = line[0];
// On the ground at walking pace: one block every ~25 m. Lagos airport (LOS)
// is at about 6.577, 3.321; Lekki is about 25 km from any airport.
const walk = (lat: number, lng: number) =>
  [...new Set(Array.from({ length: 10 }, (_, i) => latLngToCell(lat, lng + i * 0.00025, 12)))];
const nearAirport = walk(6.5774, 3.3212);
const farFromAirports = walk(6.4474, 3.5500);
const ALL_CELLS = [...line, ...nearAirport, ...farFromAirports];

type Row = { h3: string; rejected?: { reason: string } };
let POST: (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;

const claim = async (items: Array<{ h3: string; ageMs?: number; altitude?: unknown; altitudeAccuracy?: unknown }>) => {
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

/** A plane run that was at START 60 s ago, so the next batch is a 30 s+ window. */
async function planeRun(mode: string, start = START) {
  const ago = new Date(Date.now() - 60_000);
  await db!.insert(runs).values({
    id: RUN,
    userAddress: A,
    claimTokenHash: hashRunToken(TOKEN),
    startedAt: new Date(Date.now() - 600_000),
    declaredMode: mode,
    lastH3: start,
    lastClaimAt: ago,
    airAnchorH3: start,
    airAnchorAt: ago,
    airAnchorMeters: 0,
  });
}

function aircraftAt(lat: number, lon: number, onGround = false): Aircraft {
  return { hex: "800abc", callsign: "AIC101", onGround, lat, lon, altFt: 30000, gsKmh: 840, track: 270, at: new Date() };
}

describe.skipIf(!db)("declared plane runs in the claim route (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.NEXT_PUBLIC_HEX_STRENGTH = "on";
    ({ POST } = await import("./route"));
  });
  beforeEach(async () => {
    resetFlightCache();
    await db!.delete(hexActions).where(eq(hexActions.playerKey, A));
    await db!.delete(hexes).where(inArray(hexes.h3Id, ALL_CELLS));
    await db!.delete(flightSnapshots).where(eq(flightSnapshots.runId, RUN));
    await db!.delete(runs).where(eq(runs.id, RUN));
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
  });
  afterAll(async () => {
    await db!.delete(hexActions).where(eq(hexActions.playerKey, A));
    await db!.delete(hexes).where(inArray(hexes.h3Id, ALL_CELLS));
    await db!.delete(flightSnapshots).where(eq(flightSnapshots.runId, RUN));
    await db!.delete(runs).where(eq(runs.id, RUN));
    await client!.end();
  });

  it("captures in the air next to a real aircraft and keeps it on the run", async () => {
    await planeRun("plane");
    sky.near = [aircraftAt(19.0, 72.5 - 7 * 0.02 + 0.01)];
    const results = await claim(line.slice(1).map((h3) => ({ h3, ageMs: 0 })));
    expect(results.filter((r) => r.rejected)).toEqual([]);
    const [run] = await db!.select({ proof: runs.flightProof }).from(runs).where(eq(runs.id, RUN));
    expect(run.proof).toMatchObject({ hex: "800abc", by: "live" });
  });

  it("uses the phone's altitude in metres (B025b): at cruise it captures, on the ground it does not", async () => {
    await planeRun("plane");
    sky.near = [aircraftAt(19.0, 72.5 - 7 * 0.02 + 0.01)];
    // 9,150 m is about 30,000 ft, the aircraft's altitude.
    const cruise = await claim(line.slice(1).map((h3) => ({ h3, ageMs: 0, altitude: 9150, altitudeAccuracy: 20 })));
    expect(cruise.filter((r) => r.rejected)).toEqual([]);
    const [run] = await db!.select({ proof: runs.flightProof }).from(runs).where(eq(runs.id, RUN));
    // Used for the check only, never stored.
    expect(JSON.stringify(run.proof)).not.toContain("9150");

    await db!.delete(hexActions).where(eq(hexActions.playerKey, A));
    await db!.delete(hexes).where(inArray(hexes.h3Id, ALL_CELLS));
    await db!.delete(runs).where(eq(runs.id, RUN));
    resetFlightCache();
    await planeRun("plane");
    // 914 m is 3,000 ft, 27,000 ft below the aircraft: not on board.
    const low = await claim(line.slice(1).map((h3) => ({ h3, ageMs: 0, altitude: 914, altitudeAccuracy: 20 })));
    expect(low.every((r) => r.rejected?.reason === "in-flight")).toBe(true);
  });

  it("a missing or junk altitude never rejects by itself", async () => {
    await planeRun("plane");
    sky.near = [aircraftAt(19.0, 72.5 - 7 * 0.02 + 0.01)];
    const results = await claim(line.slice(1).map((h3) => ({ h3, ageMs: 0, altitude: "high", altitudeAccuracy: -1 })));
    expect(results.filter((r) => r.rejected)).toEqual([]);
  });

  it("drops the airborne blocks when no aircraft is there", async () => {
    await planeRun("plane");
    sky.near = [];
    const results = await claim(line.slice(1).map((h3) => ({ h3, ageMs: 0 })));
    expect(results.every((r) => r.rejected?.reason === "in-flight")).toBe(true);
    const owned = await db!.select({ h3: hexes.h3Id }).from(hexes).where(inArray(hexes.h3Id, ALL_CELLS));
    expect(owned).toHaveLength(0);
  });

  it("drops them too when the sky cannot be read", async () => {
    await planeRun("plane");
    sky.near = null;
    const results = await claim(line.slice(1).map((h3) => ({ h3, ageMs: 0 })));
    expect(results.every((r) => r.rejected?.reason === "in-flight")).toBe(true);
  });

  it("other modes in the air behave as before and never look at the sky", async () => {
    await planeRun("car");
    sky.near = [aircraftAt(19.0, 72.36)];
    const results = await claim(line.slice(1).map((h3) => ({ h3, ageMs: 0 })));
    expect(results.every((r) => r.rejected?.reason === "in-flight")).toBe(true);
    const snaps = await db!.select().from(flightSnapshots).where(eq(flightSnapshots.runId, RUN));
    expect(snaps).toHaveLength(0);
  });

  it("on the ground captures near an airport and nowhere else (B114)", async () => {
    await planeRun("plane", nearAirport[0]);
    sky.near = [];
    const atAirport = await claim(nearAirport.slice(1).map((h3) => ({ h3, ageMs: 0 })));
    expect(atAirport.filter((r) => r.rejected)).toEqual([]);

    await db!.delete(runs).where(eq(runs.id, RUN));
    await planeRun("plane", farFromAirports[0]);
    const away = await claim(farFromAirports.slice(1).map((h3) => ({ h3, ageMs: 0 })));
    expect(away.length).toBeGreaterThan(0);
    expect(away.every((r) => r.rejected?.reason === "plane-ground-far")).toBe(true);
    const owned = await db!.select({ h3: hexes.h3Id }).from(hexes).where(inArray(hexes.h3Id, farFromAirports));
    expect(owned).toHaveLength(0);
    const [run] = await db!.select({ rejected: runs.rejectedHexes, last: runs.lastH3 }).from(runs).where(eq(runs.id, RUN));
    expect(run.rejected).toBe(away.length);
    // The position still moves on, like any refused block.
    expect(run.last).toBe(farFromAirports[farFromAirports.length - 1]);
  });

  it("the same road away from airports still captures for a car", async () => {
    await planeRun("car", farFromAirports[0]);
    const results = await claim(farFromAirports.slice(1).map((h3) => ({ h3, ageMs: 0 })));
    expect(results.filter((r) => r.rejected)).toEqual([]);
  });
});
