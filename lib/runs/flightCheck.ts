import { and, desc, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { flightSnapshots, runs } from "@/lib/db/schema";
import {
  BOOKEND_RADIUS_KM,
  LIVE_RADIUS_KM,
  distanceKm,
  inFlightEnvelope,
  SAME_TRIP_MS,
  liveFit,
  originCandidates,
  otherTripAircraft,
  type PhoneAltitude,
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
  /**
   * B025 rule 7: the evidence of a live proof, kept on the run because
   * flight_snapshots does not keep it. When it was proved, the aircraft's
   * altitude and ground speed, its distance from the player and the run's
   * measured speed.
   */
  at?: string;
  altFt?: number | null;
  gsKmh?: number | null;
  km?: number;
  kmh?: number | null;
};

export type FlightDecision = {
  capture: boolean;
  by: "live" | "bookend" | "none";
  reason: "proved" | "no-source" | "no-aircraft" | "no-origin" | "no-candidates" | "no-match" | "other-aircraft";
  proof: FlightProof | null;
  source?: string;
  aircraft?: number;
  candidates?: number;
};

/** A batch crossed this recently is checked against the sky right now. */
export const LIVE_MAX_AGE_MS = 90_000;
/**
 * Ground snapshots: one every 5 min, at most MAX_SNAPSHOTS_PER_RUN per run
 * (an hour at the gate). Only the last one before take-off is used.
 */
export const SNAPSHOT_EVERY_MS = 5 * 60_000;
export const MAX_SNAPSHOTS_PER_RUN = 12;
/**
 * Live lookups are cached per run for a minute: once matched, the run's
 * aircraft by hex; before that, the aircraft around the player (liveMatch
 * allows for the age of each fix). A flight with wifi then costs about one
 * call a minute, not one per batch.
 */
export const LOOKUP_CACHE_MS = 60_000;
const LOOKUP_CACHE_MAX = 1_000;

type HexLookup = { source: string; aircraft: Aircraft | null };
type NearLookup = { source: string; aircraft: Aircraft[] };
const lookupCache = new Map<string, { at: number; value: HexLookup | NearLookup }>();

export function resetFlightCache(): void {
  lookupCache.clear();
}

async function cached<T extends HexLookup | NearLookup>(
  key: string,
  now: Date,
  load: () => Promise<T | null | undefined>,
): Promise<T | null | undefined> {
  const t = now.getTime();
  const hit = lookupCache.get(key);
  if (hit && t >= hit.at && t - hit.at < LOOKUP_CACHE_MS) return hit.value as T;
  const value = await load();
  if (!value) return value;
  if (lookupCache.size >= LOOKUP_CACHE_MAX) {
    for (const [k, v] of lookupCache) if (t - v.at >= LOOKUP_CACHE_MS) lookupCache.delete(k);
    if (lookupCache.size >= LOOKUP_CACHE_MAX) lookupCache.clear();
  }
  lookupCache.set(key, { at: t, value });
  return value;
}

/** aircraftByHex, cached per run. */
const lookupHex = (runId: string, hex: string, now: Date, sources: FlightSource[]) =>
  cached<HexLookup>(`hex:${runId}:${hex}`, now, () => aircraftByHex(hex, sources)).then((v) => v ?? undefined);

/** aircraftNear for a live batch, cached per run. */
const lookupNear = (runId: string, p: Point, now: Date, sources: FlightSource[]) =>
  cached<NearLookup>(`near:${runId}`, now, () => aircraftNear(p.lat, p.lon, LIVE_RADIUS_KM + 10, sources)).then(
    (v) => v ?? null,
  );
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
): Promise<"saved" | "recent" | "capped" | "no-source"> {
  const rows = await database
    .select({ at: flightSnapshots.at })
    .from(flightSnapshots)
    .where(eq(flightSnapshots.runId, params.runId))
    .orderBy(desc(flightSnapshots.at))
    .limit(MAX_SNAPSHOTS_PER_RUN);
  const last = rows[0];
  if (last && params.now.getTime() - last.at.getTime() < SNAPSHOT_EVERY_MS) return "recent";
  if (rows.length >= MAX_SNAPSHOTS_PER_RUN) return "capped";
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
    /**
     * Every wallet of the run's player (player_wallets), for rule 7 (one
     * aircraft per trip). Without it rule 7 is skipped.
     */
    player?: string[];
    /** The phone's altitude at the fix, once the client sends it (rule 5). */
    phone?: PhoneAltitude | null;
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
    let near: { source: string; aircraft: Aircraft[] } | null;
    if (proof?.hex) {
      const found = await lookupHex(params.runId, proof.hex, params.now, sources);
      near = found ? { source: found.source, aircraft: found.aircraft ? [found.aircraft] : [] } : null;
    } else {
      near = await lookupNear(params.runId, point, params.now, sources);
    }
    if (!near) return { capture: false, by: "none", reason: "no-source", proof };
    const fit = liveFit({
      at: point,
      kmh: params.kmh,
      bearing: params.bearing,
      aircraft: near.aircraft,
      stickTo: proof?.hex ?? null,
      phone: params.phone ?? null,
    });
    const match = fit?.aircraft ?? null;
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
    if (proof?.hex === match.hex) {
      return { capture: true, by: "live", reason: "proved", proof, source: near.source, aircraft: near.aircraft.length };
    }
    if (params.player?.length && (await otherTripInFlight(database, params.player, params.runId, match.hex, params.now, sources))) {
      return { capture: false, by: "none", reason: "other-aircraft", proof, source: near.source, aircraft: near.aircraft.length };
    }
    return {
      capture: true,
      by: "live",
      reason: "proved",
      proof: {
        hex: match.hex,
        callsign: match.callsign,
        by: "live",
        origin: proof?.origin,
        at: params.now.toISOString(),
        altFt: match.altFt,
        gsKmh: match.gsKmh === null ? null : Math.round(match.gsKmh),
        km: Math.round((fit?.km ?? 0) * 100) / 100,
        kmh: params.kmh === null ? null : Math.round(params.kmh),
      },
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
    // Cached per run and hex: a burst of late batches (an offline flight
    // uploaded at once) sweeps the candidates once a minute, and each batch
    // still gets its own envelope check against those positions.
    const found = await lookupHex(params.runId, hex, params.now, sources);
    if (found === undefined) break;
    answered = found.source;
    const a = found.aircraft;
    if (!a) continue;
    const dest: Point = { lat: a.lat, lon: a.lon, at: a.at };
    const flew = !a.onGround || distanceKm(origin, dest) > MOVED_KM;
    if (flew && inFlightEnvelope(origin, dest, point)) {
      if (
        params.player?.length &&
        (await otherTripInFlight(database, params.player, params.runId, a.hex, params.now, sources))
      ) {
        return { capture: false, by: "none", reason: "other-aircraft", proof, source: found.source, candidates: candidates.length };
      }
      return {
        capture: true,
        by: "bookend",
        reason: "proved",
        proof: {
          hex: a.hex,
          callsign: a.callsign,
          by: "bookend",
          origin: fromPoint(origin),
          dest: fromPoint(dest),
          at: params.now.toISOString(),
        },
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

/**
 * B025 rule 7, one aircraft per trip. True when another run of this player
 * (any of their linked wallets)
 * was proved by a different aircraft within SAME_TRIP_MS and nothing shows
 * that aircraft landed since: neither a ground snapshot of the player's runs
 * with it on the ground, nor a live lookup finding it on the ground now. A
 * passenger is on one aircraft; four airliners in five minutes is not one.
 */
export async function otherTripInFlight(
  database: Db,
  wallets: string[],
  runId: string,
  hex: string,
  now: Date,
  sources: FlightSource[] = FLIGHT_SOURCES,
): Promise<boolean> {
  const addresses = [...new Set(wallets.map((w) => w.toLowerCase()))];
  if (addresses.length === 0) return false;
  const since = new Date(now.getTime() - SAME_TRIP_MS);
  const rows = await database
    .select({ proof: runs.flightProof, startedAt: runs.startedAt, lastClaimAt: runs.lastClaimAt })
    .from(runs)
    .where(
      and(
        inArray(runs.userAddress, addresses),
        ne(runs.id, runId),
        isNotNull(runs.flightProof),
        sql`coalesce(${runs.lastClaimAt}, ${runs.startedAt}) >= ${since.toISOString()}::timestamptz`,
      ),
    );
  const previous = rows
    .map((r) => {
      const p = r.proof as FlightProof | null;
      if (!p?.hex) return null;
      // Proofs from before B025 carry no time: the run's last claim stands in.
      const at = p.at ? new Date(p.at) : (r.lastClaimAt ?? r.startedAt);
      return { hex: p.hex, at };
    })
    .filter((p): p is { hex: string; at: Date } => p !== null);
  for (const other of otherTripAircraft(previous, hex, now)) {
    const [landed] = await database
      .select({ id: flightSnapshots.id })
      .from(flightSnapshots)
      .innerJoin(runs, eq(runs.id, flightSnapshots.runId))
      .where(
        and(
          inArray(runs.userAddress, addresses),
          gte(flightSnapshots.at, other.at),
          sql`${flightSnapshots.aircraft} @> ${JSON.stringify([{ hex: other.hex, onGround: true }])}::jsonb`,
        ),
      )
      .limit(1);
    if (landed) continue;
    const live = await lookupHex(runId, other.hex, now, sources);
    if (live?.aircraft?.onGround) continue;
    return true;
  }
  return false;
}
