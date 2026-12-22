import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { flightSnapshots, runs, users } from "@/lib/db/schema";
import {
  MAX_SNAPSHOTS_PER_RUN,
  checkAirborneBatch,
  resetFlightCache,
  snapshotGround,
  type FlightProof,
} from "@/lib/runs/flightCheck";
import { bearingDeg } from "@/lib/runs/flightMatch";
import type { Aircraft, FlightSource } from "@/lib/runs/flightSources";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/runs/flightCheck
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const RUN = "00000000-0000-4000-8000-00000000f117";
// B025 rule 7: an earlier run of the same player, proved by another aircraft.
const PLAYER = "0x00000000000000000000000000000000000f2025";
const RUN_PREV = "00000000-0000-4000-8000-00000000f118";
const OTHER_WALLET = "0x00000000000000000000000000000000000f2026";
const T = new Date("2026-12-11T15:00:00Z");
const at = (min: number) => new Date(T.getTime() + min * 60_000);
// Medellin (MDE) to Bogota (BOG): about 215 km.
const MDE = { lat: 6.1645, lon: -75.4231 };
const BOG = { lat: 4.7016, lon: -74.1469 };
const MID = { lat: (MDE.lat + BOG.lat) / 2, lon: (MDE.lon + BOG.lon) / 2 };

function plane(p: Partial<Aircraft> & { lat: number; lon: number }): Aircraft {
  return { hex: "0acb03", callsign: "AVA9321", onGround: false, altFt: 24000, gsKmh: 750, track: bearingDeg(MDE, BOG), at: T, ...p };
}

/** A fake ADS-B source: what it sees around a point, and where each hex is. */
function sky(opts: { near?: Aircraft[] | null; hexes?: Record<string, Aircraft | null> | null }): FlightSource & {
  calls: number;
} {
  const s = {
    name: "fake",
    calls: 0,
    enabled: () => true,
    point: async () => {
      s.calls += 1;
      return opts.near === undefined ? [] : opts.near;
    },
    byHex: async (hex: string) => {
      s.calls += 1;
      if (opts.hexes === null) return undefined;
      return opts.hexes?.[hex] ?? null;
    },
  };
  return s;
}

describe.skipIf(!db)("declared flight check (database)", () => {
  beforeEach(async () => {
    resetFlightCache();
    await db!.delete(flightSnapshots).where(eq(flightSnapshots.runId, RUN));
  });
  afterAll(async () => {
    if (db) await db.delete(flightSnapshots).where(eq(flightSnapshots.runId, RUN));
  });

  async function groundAtMde(aircraft: Aircraft[]) {
    const src = sky({ near: aircraft });
    expect(await snapshotGround(db!, { runId: RUN, ...MDE, now: at(0), sources: [src] })).toBe("saved");
  }

  it("takes one ground snapshot every 5 min, up to the cap per run", async () => {
    const src = sky({ near: [] });
    const snap = (min: number, sources = [src]) => snapshotGround(db!, { runId: RUN, ...MDE, now: at(min), sources });
    expect(await snap(0)).toBe("saved");
    expect(await snap(1.5)).toBe("recent");
    expect(await snap(4.9)).toBe("recent");
    expect(await snap(5)).toBe("saved");
    expect(src.calls).toBe(2);
    for (let i = 2; i < MAX_SNAPSHOTS_PER_RUN; i++) expect(await snap(i * 5)).toBe("saved");
    expect(await snap(MAX_SNAPSHOTS_PER_RUN * 5)).toBe("capped");
    expect(await snap(MAX_SNAPSHOTS_PER_RUN * 5 + 30)).toBe("capped");
    expect(src.calls).toBe(MAX_SNAPSHOTS_PER_RUN);

    await db!.delete(flightSnapshots).where(eq(flightSnapshots.runId, RUN));
    expect(await snap(200, [sky({ near: null })])).toBe("no-source");
  });

  it("looks a matched aircraft up once a minute per run, not once per batch", async () => {
    const proof: FlightProof = { hex: "0acb03", callsign: "AVA9321", by: "live" };
    const src = sky({ hexes: { "0acb03": plane({ ...MID, at: at(30) }) } });
    const batch = (min: number) =>
      checkAirborneBatch(db!, {
        runId: RUN,
        proof,
        end: MID,
        crossed: at(min),
        now: at(min),
        kmh: 760,
        bearing: null,
        sources: [src],
      });
    for (const min of [30, 30.25, 30.5, 30.9]) {
      expect(await batch(min)).toMatchObject({ capture: true, by: "live", proof: { hex: "0acb03" } });
    }
    expect(src.calls).toBe(1);
    expect(await batch(31)).toMatchObject({ capture: true, by: "live" });
    expect(src.calls).toBe(2);
  });

  it("a burst of late batches without a match sweeps the candidates once a minute", async () => {
    const ground = [0, 1, 2, 3, 4].map((k) =>
      plane({ hex: `ab00${k}0`, lat: MDE.lat + k * 0.001, lon: MDE.lon, onGround: true }),
    );
    await groundAtMde(ground);
    const src = sky({ hexes: {} });
    const late = (sec: number) =>
      checkAirborneBatch(db!, {
        runId: RUN,
        proof: null,
        end: MID,
        crossed: at(10 + sec / 60),
        now: at(120 + sec / 60),
        kmh: null,
        bearing: null,
        sources: [src],
      });
    for (let i = 0; i < 10; i++) expect(await late(i)).toMatchObject({ capture: false, reason: "no-match" });
    expect(src.calls).toBe(5);
    await late(61);
    expect(src.calls).toBe(10);
  });

  it("before a match, looks around the player once a minute per run, not once per batch", async () => {
    const src = sky({ near: [] });
    const batch = (min: number) =>
      checkAirborneBatch(db!, {
        runId: RUN,
        proof: null,
        end: MID,
        crossed: at(min),
        now: at(min),
        kmh: 760,
        bearing: null,
        sources: [src],
      });
    for (const min of [30, 30.25, 30.5, 30.9]) expect(await batch(min)).toMatchObject({ capture: false, reason: "no-aircraft" });
    expect(src.calls).toBe(1);
    await batch(31);
    expect(src.calls).toBe(2);
  });

  it("proves an offline flight by the aircraft from the origin now at the destination", async () => {
    await groundAtMde([plane({ ...MDE, lat: MDE.lat + 0.005, onGround: true, at: at(0) })]);
    const src = sky({ hexes: { "0acb03": plane({ ...BOG, onGround: true, at: at(70) }) } });
    const d = await checkAirborneBatch(db!, {
      runId: RUN,
      proof: null,
      end: MID,
      crossed: at(30),
      now: at(70),
      kmh: 760,
      bearing: null,
      sources: [src],
    });
    expect(d).toMatchObject({ capture: true, by: "bookend", reason: "proved" });
    expect(d.proof?.hex).toBe("0acb03");
    expect(d.proof?.dest?.lat).toBeCloseTo(BOG.lat);

    // The next late batch of the same flight needs no lookup.
    const quiet = sky({ hexes: null });
    const next = await checkAirborneBatch(db!, {
      runId: RUN,
      proof: d.proof,
      end: { lat: MID.lat - 0.2, lon: MID.lon + 0.2 },
      crossed: at(40),
      now: at(71),
      kmh: null,
      bearing: null,
      sources: [quiet],
    });
    expect(next).toMatchObject({ capture: true, by: "bookend" });
    expect(quiet.calls).toBe(0);
  });

  it("drops a flight whose origin aircraft went elsewhere or never moved", async () => {
    await groundAtMde([plane({ ...MDE, lat: MDE.lat + 0.005, onGround: true, at: at(0) })]);
    const elsewhere = sky({ hexes: { "0acb03": plane({ lat: 10.4, lon: -75.5, at: at(70) }) } });
    const base = { runId: RUN, proof: null, end: MID, crossed: at(30), now: at(70), kmh: null, bearing: null };
    expect(await checkAirborneBatch(db!, { ...base, sources: [elsewhere] })).toMatchObject({
      capture: false,
      reason: "no-match",
    });
    resetFlightCache();
    const parked = sky({ hexes: { "0acb03": plane({ ...MDE, onGround: true, at: at(70) }) } });
    expect(await checkAirborneBatch(db!, { ...base, sources: [parked] })).toMatchObject({
      capture: false,
      reason: "no-match",
    });
    resetFlightCache();
    const gone = sky({ hexes: {} });
    expect(await checkAirborneBatch(db!, { ...base, sources: [gone] })).toMatchObject({
      capture: false,
      reason: "no-match",
    });
  });

  it("drops a late batch with no ground snapshot, or no aircraft near it, or no source", async () => {
    const base = { runId: RUN, proof: null, end: MID, crossed: at(30), now: at(70), kmh: null, bearing: null };
    expect(await checkAirborneBatch(db!, { ...base, sources: [sky({})] })).toMatchObject({
      capture: false,
      reason: "no-origin",
    });
    await groundAtMde([plane({ lat: MDE.lat + 0.3, lon: MDE.lon, onGround: true })]);
    expect(await checkAirborneBatch(db!, { ...base, sources: [sky({})] })).toMatchObject({
      capture: false,
      reason: "no-candidates",
    });
    await db!.delete(flightSnapshots).where(eq(flightSnapshots.runId, RUN));
    await groundAtMde([plane({ ...MDE, onGround: true })]);
    expect(await checkAirborneBatch(db!, { ...base, sources: [sky({ hexes: null })] })).toMatchObject({
      capture: false,
      reason: "no-source",
    });
  });

  it("proves a batch seen live next to an airborne aircraft, then sticks to it", async () => {
    const base = { runId: RUN, proof: null as FlightProof | null, end: MID, crossed: at(30), now: at(30.5), kmh: 760, bearing: bearingDeg(MDE, BOG) };
    const live = sky({ near: [plane({ ...MID, lat: MID.lat + 0.02, at: at(30.5) })] });
    const d = await checkAirborneBatch(db!, { ...base, sources: [live] });
    expect(d).toMatchObject({ capture: true, by: "live", proof: { hex: "0acb03", by: "live" } });

    const other = sky({ near: [plane({ ...MID, hex: "bbbbbb", at: at(31) })] });
    expect(
      await checkAirborneBatch(db!, { ...base, proof: d.proof, crossed: at(31), now: at(31), sources: [other] }),
    ).toMatchObject({ capture: false, reason: "no-aircraft" });

    resetFlightCache();
    const empty = sky({ near: [] });
    expect(await checkAirborneBatch(db!, { ...base, sources: [empty] })).toMatchObject({
      capture: false,
      reason: "no-aircraft",
    });
    resetFlightCache();
    expect(await checkAirborneBatch(db!, { ...base, sources: [sky({ near: null })] })).toMatchObject({
      capture: false,
      reason: "no-source",
    });
  });
});

describe.skipIf(!db)("one aircraft per trip (database, B025 rule 7)", () => {
  const live = (hex: string) => sky({ near: [plane({ ...MID, hex, lat: MID.lat + 0.02, at: at(3) })], hexes: {} });
  const batch = (src: FlightSource) =>
    checkAirborneBatch(db!, {
      runId: RUN,
      proof: null,
      end: MID,
      crossed: at(3),
      now: at(3),
      kmh: 760,
      bearing: null,
      // The run's own wallet first; the earlier run belongs to the other linked wallet in one case.
      player: [OTHER_WALLET, PLAYER],
      sources: [src],
    });

  beforeEach(async () => {
    resetFlightCache();
    await db!.delete(flightSnapshots).where(inArray(flightSnapshots.runId, [RUN, RUN_PREV]));
    await db!.delete(runs).where(eq(runs.id, RUN_PREV));
    await db!.insert(users).values({ address: PLAYER }).onConflictDoNothing();
    await db!.insert(runs).values({
      id: RUN_PREV,
      userAddress: PLAYER,
      startedAt: at(-2),
      lastClaimAt: at(0),
      flightProof: { hex: "aaaaaa", callsign: "THA950", by: "live", at: at(0).toISOString() },
    });
  });
  afterAll(async () => {
    if (!db) return;
    await db.delete(flightSnapshots).where(inArray(flightSnapshots.runId, [RUN, RUN_PREV]));
    await db.delete(runs).where(eq(runs.id, RUN_PREV));
  });

  it("refuses a second aircraft 3 min after another one proved a run", async () => {
    expect(await batch(live("bbbbbb"))).toMatchObject({ capture: false, reason: "other-aircraft" });
  });

  it("the same aircraft again is fine", async () => {
    expect(await batch(live("aaaaaa"))).toMatchObject({ capture: true, by: "live", proof: { hex: "aaaaaa" } });
  });

  it("a new aircraft is fine once the earlier one was seen on the ground", async () => {
    await db!.insert(flightSnapshots).values({
      runId: RUN_PREV,
      at: at(1),
      ...MDE,
      source: "fake",
      aircraft: [{ ...plane({ ...MDE, hex: "aaaaaa", onGround: true }), at: at(1).toISOString() }],
    });
    const d = await batch(live("bbbbbb"));
    expect(d).toMatchObject({ capture: true, by: "live", proof: { hex: "bbbbbb", kmh: 760, gsKmh: 750, altFt: 24000 } });
    expect(d.proof?.km).toBeLessThan(3);
    expect(d.proof?.at).toBe(at(3).toISOString());
  });

  it("or when a live lookup finds it on the ground now", async () => {
    const src = sky({
      near: [plane({ ...MID, hex: "bbbbbb", lat: MID.lat + 0.02, at: at(3) })],
      hexes: { aaaaaa: plane({ ...BOG, hex: "aaaaaa", onGround: true, at: at(3) }) },
    });
    expect(await batch(src)).toMatchObject({ capture: true, proof: { hex: "bbbbbb" } });
  });

  it("sees the other aircraft on any linked wallet, not only this one", async () => {
    // The earlier proof is on PLAYER; a check passing only OTHER_WALLET does not see it.
    const alone = await checkAirborneBatch(db!, {
      runId: RUN,
      proof: null,
      end: MID,
      crossed: at(3),
      now: at(3),
      kmh: 760,
      bearing: null,
      player: [OTHER_WALLET],
      sources: [live("bbbbbb")],
    });
    expect(alone).toMatchObject({ capture: true });
    resetFlightCache();
    expect(await batch(live("bbbbbb"))).toMatchObject({ capture: false, reason: "other-aircraft" });
  });

  it("more than 3 h later is a new trip", async () => {
    await db!.update(runs).set({ lastClaimAt: at(-200), startedAt: at(-201), flightProof: { hex: "aaaaaa", callsign: "THA950", by: "live", at: at(-200).toISOString() } }).where(eq(runs.id, RUN_PREV));
    expect(await batch(live("bbbbbb"))).toMatchObject({ capture: true, proof: { hex: "bbbbbb" } });
  });
});

// One pool for both blocks: closed once, after the last one.
afterAll(async () => {
  await client?.end();
});
