import { and, desc, eq, lte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { flightSnapshots } from "@/lib/db/schema";
import {
  BOOKEND_RADIUS_KM,
  LIVE_RADIUS_KM,
  distanceKm,
  inFlightEnvelope,
  liveMatch,
  originCandidates,
  type Point,
} from "@/lib/runs/flightMatch";
import {
  FLIGHT_SOURCES,
  aircraftByHex,
  aircraftNear,
  type Aircraft,
  type FlightSource,
} from "@/lib/runs/flightSources";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

/** Stored on runs.flight_proof. Times as ISO strings. */
export type FlightProof = {
  hex: string;
  callsign: string | null;
  by: "live" | "bookend";
  origin?: { lat: number; lon: number; at: string };
  dest?: { lat: number; lon: number; at: string };
};

export type FlightDecision = {
  capture: boolean;
  by: "live" | "bookend" | "none";
  reason: "proved" | "no-source" | "no-aircraft" | "no-origin" | "no-candidates" | "no-match";
  proof: FlightProof | null;
  source?: string;
  aircraft?: number;
  candidates?: number;
};

/** A batch crossed this recently is checked against the sky right now. */
export const LIVE_MAX_AGE_MS = 90_000;
/** One ground snapshot per run per minute at most. */
export const SNAPSHOT_EVERY_MS = 60_000;
const MAX_CANDIDATES = 5;
/** An aircraft this far from the origin has flown since. */
const MOVED_KM = 20;

const toPoint = (p: { lat: number; lon: number; at: string }): Point => ({
  lat: p.lat,
  lon: p.lon,
  at: new Date(p.at),
});
const fromPoint = (p: Point) => ({ lat: p.lat, lon: p.lon, at: p.at.toISOString() });

function parseAircraft(raw: unknown): Aircraft[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is Record<string, unknown> => !!a && typeof a === "object")
    .filter((a) => typeof a.hex === "string" && typeof a.lat === "number" && typeof a.lon === "number")
    .map((a) => ({ ...(a as unknown as Aircraft), at: new Date(String(a.at)) }));
}

/**
 * While a declared plane run is on the ground, remember which aircraft are
 * around the player: one of them is the origin bookend of the flight.
 */
export async function snapshotGround(
  database: Db,
  params: { runId: string; lat: number; lon: number; now: Date; sources?: FlightSource[] },
): Promise<"saved" | "recent" | "no-source"> {
  const [last] = await database
    .select({ at: flightSnapshots.at })
    .from(flightSnapshots)
    .where(eq(flightSnapshots.runId, params.runId))
    .orderBy(desc(flightSnapshots.at))
    .limit(1);
  if (last && params.now.getTime() - last.at.getTime() < SNAPSHOT_EVERY_MS) return "recent";
  const near = await aircraftNear(params.lat, params.lon, BOOKEND_RADIUS_KM, params.sources ?? FLIGHT_SOURCES);
  if (!near) return "no-source";
  await database.insert(flightSnapshots).values({
    runId: params.runId,
    at: params.now,
    lat: params.lat,
    lon: params.lon,
    source: near.source,
    aircraft: near.aircraft.map((a) => ({ ...a, at: a.at.toISOString() })),
  });
  return "saved";
}

/**
 * May an airborne batch of a declared plane run capture? Owner decision
 * (11 Dec 2026): only when a real aircraft is there; otherwise the blocks
 * are dropped. Ladder: a bookend proof already on the run; a live match for a
 * batch crossed in the last 90 s; for a batch uploaded late (offline flight),
 * an aircraft from the last ground snapshot that is now where the batch's
 * path leads.
 */
export async function checkAirborneBatch(
  database: Db,
  params: {
    runId: string;
    proof: FlightProof | null;
    end: { lat: number; lon: number };
    crossed: Date;
    now: Date;
    kmh: number | null;
    bearing: number | null;
    sources?: FlightSource[];
  },
): Promise<FlightDecision> {
  const sources = params.sources ?? FLIGHT_SOURCES;
  const point: Point = { ...params.end, at: params.crossed };
  const proof = params.proof;

  if (proof?.origin && proof.dest) {
    const dest = toPoint(proof.dest);
    if (params.crossed <= dest.at && inFlightEnvelope(toPoint(proof.origin), dest, point)) {
      return { capture: true, by: "bookend", reason: "proved", proof };
    }
  }

  if (params.now.getTime() - params.crossed.getTime() <= LIVE_MAX_AGE_MS) {
    const near = await aircraftNear(point.lat, point.lon, LIVE_RADIUS_KM + 10, sources);
    if (!near) return { capture: false, by: "none", reason: "no-source", proof };
    const match = liveMatch({
      at: point,
      kmh: params.kmh,
      bearing: params.bearing,
      aircraft: near.aircraft,
      stickTo: proof?.hex ?? null,
    });
    if (!match) {
      return {
        capture: false,
        by: "none",
        reason: "no-aircraft",
        proof,
        source: near.source,
        aircraft: near.aircraft.length,
      };
    }
    return {
      capture: true,
      by: "live",
      reason: "proved",
      proof: { hex: match.hex, callsign: match.callsign, by: "live", origin: proof?.origin },
      source: near.source,
      aircraft: near.aircraft.length,
    };
  }

  const [snap] = await database
    .select()
    .from(flightSnapshots)
    .where(and(eq(flightSnapshots.runId, params.runId), lte(flightSnapshots.at, params.crossed)))
    .orderBy(desc(flightSnapshots.at))
    .limit(1);
  const origin: Point | null = snap
    ? { lat: snap.lat, lon: snap.lon, at: snap.at }
    : proof?.origin
      ? toPoint(proof.origin)
      : null;
  if (!origin) return { capture: false, by: "none", reason: "no-origin", proof };
  const candidates = proof?.hex
    ? [proof.hex]
    : originCandidates(origin, snap ? parseAircraft(snap.aircraft) : [], MAX_CANDIDATES).map((a) => a.hex);
  if (candidates.length === 0) {
    return { capture: false, by: "none", reason: "no-candidates", proof, candidates: 0 };
  }
  let answered: string | undefined;
  for (const hex of candidates) {
    const found = await aircraftByHex(hex, sources);
    if (found === undefined) break;
    answered = found.source;
    const a = found.aircraft;
    if (!a) continue;
    const dest: Point = { lat: a.lat, lon: a.lon, at: a.at };
    const flew = !a.onGround || distanceKm(origin, dest) > MOVED_KM;
    if (flew && inFlightEnvelope(origin, dest, point)) {
      return {
        capture: true,
        by: "bookend",
        reason: "proved",
        proof: { hex: a.hex, callsign: a.callsign, by: "bookend", origin: fromPoint(origin), dest: fromPoint(dest) },
        source: found.source,
        candidates: candidates.length,
      };
    }
  }
  return {
    capture: false,
    by: "none",
    reason: answered ? "no-match" : "no-source",
    proof,
    source: answered,
    candidates: candidates.length,
  };
}
