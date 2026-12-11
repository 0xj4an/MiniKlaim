import type { Aircraft } from "@/lib/runs/flightSources";

/**
 * Rules for proving a declared plane run is on a real aircraft (B006, owner
 * decision 11 Dec 2026: airborne blocks of a plane run count only when a
 * real aircraft is there). Pure functions; lib/runs/flightCheck.ts does the
 * lookups and storage.
 */

export type Point = { lat: number; lon: number; at: Date };

const EARTH_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angleGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** A live point match: the aircraft within this of the player. */
export const LIVE_RADIUS_KM = 15;
export const SPEED_LOW = 0.6;
export const SPEED_HIGH = 1.5;
export const TRACK_MAX_DEG = 45;
/** Below this the run's own bearing is noise and is not compared. */
export const BEARING_MIN_KM = 2;

/**
 * The aircraft that fits a run position seen live, or null. Airborne only;
 * the slack grows with how old the aircraft's fix is. Once a run has matched
 * an aircraft, only that same one counts (`stickTo`).
 */
export function liveMatch(params: {
  at: Point;
  kmh: number | null;
  bearing: number | null;
  aircraft: Aircraft[];
  stickTo?: string | null;
}): Aircraft | null {
  let best: { a: Aircraft; km: number } | null = null;
  for (const a of params.aircraft) {
    if (a.onGround) continue;
    if (params.stickTo && a.hex !== params.stickTo) continue;
    const ageSec = Math.abs(params.at.at.getTime() - a.at.getTime()) / 1000;
    const slackKm = ((a.gsKmh ?? 0) * ageSec) / 3600;
    const km = distanceKm(params.at, a);
    if (km > LIVE_RADIUS_KM + slackKm) continue;
    if (params.stickTo) return a;
    if (params.kmh !== null && a.gsKmh !== null) {
      if (a.gsKmh < SPEED_LOW * params.kmh || a.gsKmh > SPEED_HIGH * params.kmh) continue;
    }
    if (params.bearing !== null && a.track !== null && angleGap(params.bearing, a.track) > TRACK_MAX_DEG) {
      continue;
    }
    if (!best || km < best.km) best = { a, km };
  }
  return best?.a ?? null;
}

/** Bookends: the same aircraft this close to the player at both ends (airports are a few km long). */
export const BOOKEND_RADIUS_KM = 5;
export const FLIGHT_MAX_KMH = 1100;
export const FLIGHT_PATH_RATIO = 1.3;
/** Hex size, GPS noise and the aircraft's own taxiing. */
export const ENVELOPE_SLACK_KM = 5;

/** Candidate aircraft of an origin snapshot: near the player, any state. */
export function originCandidates(origin: Point, aircraft: Aircraft[], max = 5): Aircraft[] {
  return aircraft
    .map((a) => ({ a, km: distanceKm(origin, a) }))
    .filter((c) => c.km <= BOOKEND_RADIUS_KM)
    .sort((x, y) => x.km - y.km)
    .slice(0, max)
    .map((c) => c.a);
}

/** Is the aircraft, as seen now, where the player is now? */
export function atDestination(player: { lat: number; lon: number }, now: Aircraft | null): boolean {
  return now !== null && distanceKm(player, now) <= BOOKEND_RADIUS_KM;
}

/**
 * Can a point crossed at `p.at` lie on a flight from `origin` to `dest`?
 * Reachable from the origin in the time since, able to reach the destination
 * in the time left, at airliner speed, and not a detour longer than
 * FLIGHT_PATH_RATIO times the direct line.
 */
export function inFlightEnvelope(origin: Point, dest: Point, p: Point): boolean {
  const t = p.at.getTime();
  if (t < origin.at.getTime() || t > dest.at.getTime()) return false;
  const fromOrigin = distanceKm(origin, p);
  const toDest = distanceKm(p, dest);
  const maxKmPerMs = FLIGHT_MAX_KMH / 3_600_000;
  if (fromOrigin > maxKmPerMs * (t - origin.at.getTime()) + ENVELOPE_SLACK_KM) return false;
  if (toDest > maxKmPerMs * (dest.at.getTime() - t) + ENVELOPE_SLACK_KM) return false;
  return fromOrigin + toDest <= FLIGHT_PATH_RATIO * distanceKm(origin, dest) + ENVELOPE_SLACK_KM;
}
