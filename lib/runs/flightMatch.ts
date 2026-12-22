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

/**
 * B025 tolerances, signed off by Trust and Safety on 2026-12-22
 * (equipo/reportes/trust-and-safety/2026-12-22-B025-flight-tolerance.md).
 * A passenger's GPS sits within about 1 km of their aircraft's ADS-B fix, so
 * 15 km let any traffic on a busy approach match.
 */
/** A live point match: the aircraft within this of the player, plus age slack. */
export const LIVE_RADIUS_KM = 5;
/** Aircraft ground speed over the run's measured speed (wind at cruise and phone noise). */
export const SPEED_LOW = 0.75;
export const SPEED_HIGH = 1.33;
/** At or above this an airliner is at cruise: the run must be this fast. */
export const HIGH_ALT_FT = 20_000;
export const HIGH_ALT_MIN_KMH = 600;
/** Below this it flies at most 250 kt (plus wind): the run cannot be faster. */
export const LOW_ALT_FT = 10_000;
export const LOW_ALT_MAX_KMH = 560;
/** Phone altitude, when the client sends it. */
export const PHONE_ALT_ACCURACY_M = 150;
export const PHONE_ALT_GAP_FT = 3_000;
export const PHONE_GROUND_FT = 1_000;
export const AIRCRAFT_AIRBORNE_FT = 5_000;
export const TRACK_MAX_DEG = 45;
/** Below this the run's own bearing is noise and is not compared. */
export const BEARING_MIN_KM = 2;

/** The phone's own altitude at the fix (coords.altitude), in feet. */
export type PhoneAltitude = { ft: number; accuracyM: number | null };

/**
 * Could a passenger moving at `kmh` (the server's measured speed) be on board
 * this aircraft? Rules 2 to 5 of the B025 spec. Rule 1 (no measured speed, no
 * proof) is the caller's: `kmh` here is always a number.
 */
export function passengerFits(a: Aircraft, kmh: number, phone?: PhoneAltitude | null): boolean {
  if (a.onGround || a.altFt === null || a.gsKmh === null) return false;
  if (!(kmh > 0)) return false;
  const ratio = a.gsKmh / kmh;
  if (ratio < SPEED_LOW || ratio > SPEED_HIGH) return false;
  if (a.altFt >= HIGH_ALT_FT && kmh < HIGH_ALT_MIN_KMH) return false;
  if (a.altFt < LOW_ALT_FT && kmh > LOW_ALT_MAX_KMH) return false;
  if (phone) {
    const sure = phone.accuracyM !== null && phone.accuracyM <= PHONE_ALT_ACCURACY_M;
    // Both checks only with a good vertical fix: some Android phones report
    // altitude 0 with no accuracy when they have none (Reviewer, T&S, #655).
    if (sure && Math.abs(phone.ft - a.altFt) > PHONE_ALT_GAP_FT) return false;
    if (sure && phone.ft < PHONE_GROUND_FT && a.altFt > AIRCRAFT_AIRBORNE_FT) return false;
  }
  return true;
}

export const FT_PER_M = 3.28084;
/** Phone altitudes outside this (metres) are GPS junk, not a fix. */
export const PHONE_ALT_MIN_M = -500;
export const PHONE_ALT_MAX_M = 20_000;
export const PHONE_ACC_MAX_M = 10_000;

/**
 * Rule 5 input from a claim batch (B025b, #647): the phone sends
 * coords.altitude and coords.altitudeAccuracy in metres on plane runs. Takes
 * the last block of the batch with a usable altitude (the batch's end, which
 * is the point checked) and converts the altitude to feet; accuracy stays in
 * metres. Anything missing or out of range gives null, so rule 5 is skipped
 * and the claim goes on: a bad altitude never rejects a block by itself.
 */
export function phoneAltitudeOf(items: Array<{ altitude?: unknown; altitudeAccuracy?: unknown }>): PhoneAltitude | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const alt = items[i].altitude;
    if (typeof alt !== "number" || !Number.isFinite(alt) || alt < PHONE_ALT_MIN_M || alt > PHONE_ALT_MAX_M) continue;
    const acc = items[i].altitudeAccuracy;
    const accuracyM =
      typeof acc === "number" && Number.isFinite(acc) && acc > 0 && acc <= PHONE_ACC_MAX_M ? acc : null;
    return { ft: alt * FT_PER_M, accuracyM };
  }
  return null;
}

export type LiveFit = { aircraft: Aircraft; km: number };

/**
 * The aircraft that fits a run position seen live, with its distance, or
 * null. Airborne only; the slack grows with how old the aircraft's fix is.
 * A first match needs the run's measured speed (rule 1) and an aircraft a
 * passenger could be on (passengerFits). Once a run has matched an aircraft,
 * only that same one counts (`stickTo`) and being next to it is enough.
 */
export function liveFit(params: {
  at: Point;
  kmh: number | null;
  bearing: number | null;
  aircraft: Aircraft[];
  stickTo?: string | null;
  phone?: PhoneAltitude | null;
}): LiveFit | null {
  if (!params.stickTo && (params.kmh === null || !(params.kmh > 0))) return null;
  let best: LiveFit | null = null;
  for (const a of params.aircraft) {
    if (a.onGround) continue;
    if (params.stickTo && a.hex !== params.stickTo) continue;
    const ageSec = Math.abs(params.at.at.getTime() - a.at.getTime()) / 1000;
    const slackKm = ((a.gsKmh ?? 0) * ageSec) / 3600;
    const km = distanceKm(params.at, a);
    if (km > LIVE_RADIUS_KM + slackKm) continue;
    if (params.stickTo) return { aircraft: a, km };
    if (!passengerFits(a, params.kmh as number, params.phone)) continue;
    if (params.bearing !== null && a.track !== null && angleGap(params.bearing, a.track) > TRACK_MAX_DEG) {
      continue;
    }
    if (!best || km < best.km) best = { aircraft: a, km };
  }
  return best;
}

/** liveFit without the distance. */
export function liveMatch(params: Parameters<typeof liveFit>[0]): Aircraft | null {
  return liveFit(params)?.aircraft ?? null;
}

/**
 * Rule 7, one aircraft per trip: a proof on a new aircraft within this long
 * of a proof on another one needs that other aircraft seen on the ground in
 * between (it landed).
 */
export const SAME_TRIP_MS = 3 * 3_600_000;

/** The other aircraft that proved this player's runs within SAME_TRIP_MS before `now`. */
export function otherTripAircraft(
  previous: Array<{ hex: string; at: Date }>,
  hex: string,
  now: Date,
): Array<{ hex: string; at: Date }> {
  const latest = new Map<string, Date>();
  for (const p of previous) {
    if (p.hex === hex) continue;
    const age = now.getTime() - p.at.getTime();
    if (age < 0 || age > SAME_TRIP_MS) continue;
    const seen = latest.get(p.hex);
    if (!seen || p.at > seen) latest.set(p.hex, p.at);
  }
  return [...latest].map(([h, at]) => ({ hex: h, at }));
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
