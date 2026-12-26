import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createLogger } from "@/lib/logger";
import { processShared } from "@/lib/processShared";

const log = createLogger("runs:airportNear");

/**
 * A declared plane run captures on the ground only this close to an airport
 * (B114, 0xj4an 26 Dec 2026): taxi, takeoff and landing. Away from airports
 * a "plane" on the ground is a car or a bus, and the 12-25 road trip took
 * 1,383 blocks that way. In the air nothing changes (flightCheck, B025).
 * Trust and Safety's replay: 5 km keeps 91% of the owner's real airport
 * blocks and 0 of that road trip.
 */
export const PLANE_GROUND_RADIUS_KM = 5;

/** Where the trimmed OurAirports points live (see lib/runs/data/README.md). */
export const AIRPORTS_FILE = join(process.cwd(), "lib", "runs", "data", "airports.csv");

const CELL_DEG = 0.1;
const EARTH_KM = 6371.0088;
const KM_PER_DEG_LAT = (Math.PI * EARTH_KM) / 180;

export type AirportIndex = {
  points: number;
  /** Distance in km to the nearest airport point, or Infinity past `maxKm`. */
  nearestKm(lat: number, lng: number, maxKm?: number): number;
};

const key = (latCell: number, lngCell: number) => latCell * 4000 + lngCell;

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLng = (lng2 - lng1) * r;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * A grid index over "lat,lng" lines: 0.1 degree cells, each holding its
 * points as one flat array. A lookup reads only the cells a `maxKm` circle
 * can touch, so a claim batch costs a few dozen distance checks, no DB.
 */
export function buildAirportIndex(text: string): AirportIndex {
  const cells = new Map<number, number[]>();
  let points = 0;
  for (const line of text.split("\n")) {
    const comma = line.indexOf(",");
    if (comma < 0) continue;
    const lat = Number(line.slice(0, comma));
    const lng = Number(line.slice(comma + 1));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const k = key(Math.floor(lat / CELL_DEG), Math.floor(lng / CELL_DEG));
    const list = cells.get(k);
    if (list) list.push(lat, lng);
    else cells.set(k, [lat, lng]);
    points += 1;
  }
  const lngCells = Math.round(360 / CELL_DEG);
  return {
    points,
    nearestKm(lat, lng, maxKm = PLANE_GROUND_RADIUS_KM) {
      const latSpan = Math.ceil(maxKm / KM_PER_DEG_LAT / CELL_DEG);
      // Longitude cells shrink toward the poles; near them, scan the ring.
      const cos = Math.cos((Math.min(Math.abs(lat), 89.9) * Math.PI) / 180);
      const lngSpan = Math.min(
        Math.ceil(lngCells / 2),
        Math.ceil(maxKm / (KM_PER_DEG_LAT * cos) / CELL_DEG),
      );
      const latCell = Math.floor(lat / CELL_DEG);
      const lngCell = Math.floor(lng / CELL_DEG);
      let best = Number.POSITIVE_INFINITY;
      for (let i = -latSpan; i <= latSpan; i++) {
        for (let j = -lngSpan; j <= lngSpan; j++) {
          // Wrap across the antimeridian (cells -1800 .. 1799).
          let c = lngCell + j;
          if (c < -lngCells / 2) c += lngCells;
          else if (c >= lngCells / 2) c -= lngCells;
          const list = cells.get(key(latCell + i, c));
          if (!list) continue;
          for (let p = 0; p < list.length; p += 2) {
            const d = haversineKm(lat, lng, list[p], list[p + 1]);
            if (d < best) best = d;
          }
        }
      }
      return best <= maxKm ? best : Number.POSITIVE_INFINITY;
    },
  };
}

// On globalThis: a production build can hold this module once per route,
// and the claim route, /api/health and the boot warm-up must share one
// table (lib/processShared.ts).
const state = processShared("airportIndex", () => ({
  cached: null as AirportIndex | null,
  tried: false,
}));

/**
 * The airport index, read once per process (instrumentation.ts loads it at
 * boot). Null when the file is missing or empty: then the ground rule is off
 * (blocks count as before) and the error is logged, so a packaging mistake
 * costs no real player a block. /api/health shows the count.
 */
export function airportIndex(): AirportIndex | null {
  if (state.cached || state.tried) return state.cached;
  state.tried = true;
  try {
    const index = buildAirportIndex(readFileSync(AIRPORTS_FILE, "utf8"));
    if (index.points === 0) throw new Error("no points");
    log.info("airports loaded", { points: index.points });
    state.cached = index;
  } catch (e) {
    log.error("airports file unreadable; plane ground rule off", {
      path: AIRPORTS_FILE,
      message: e instanceof Error ? e.message : String(e),
    });
  }
  return state.cached;
}

/**
 * True when a declared plane run on the ground may capture at this point.
 * True too when the airport table could not be read (see airportIndex).
 */
export function planeGroundAllowed(lat: number, lng: number): boolean {
  const index = airportIndex();
  if (!index) return true;
  return index.nearestKm(lat, lng, PLANE_GROUND_RADIUS_KM) <= PLANE_GROUND_RADIUS_KM;
}
