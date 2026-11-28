type Box = { west: number; south: number; east: number; north: number };
import { RUN_DOT_ZOOM } from "@/lib/map/runDots";

/**
 * `bbox=west,south,east,north` and `z=<zoom>` from a run-map request.
 *
 * Longitudes may run past 180, as MapLibre reports a view across the
 * antimeridian; latitudes must be real. A zoom below the dot zoom asks for
 * one block per dot; at or above it, every block in the box.
 */
export function parseViewBox(
  bbox: string,
  zoomRaw: string | null,
): { box: Box; dotZoom: number | null } | null {
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [west, south, east, north] = parts;
  if (south < -90 || north > 90 || south > north) return null;
  if (west < -540 || east > 540 || west > east) return null;
  const zoom = zoomRaw === null ? NaN : Number(zoomRaw);
  if (!Number.isFinite(zoom) || zoom < -2 || zoom > 24) return null;
  return {
    box: { west, south, east, north },
    dotZoom: zoom < RUN_DOT_ZOOM ? zoom : null,
  };
}

/** Each side of the view grown by this share of its size for a request. */
export const VIEW_BOX_GROW = 0.5;

/** How long a far view's blocks are kept before a pan asks again. */
export const VIEW_BOX_MAX_AGE_MS = 2 * 60_000;

export function growBounds(b: Box, share: number): Box {
  const dLat = (b.north - b.south) * share;
  const dLng = (b.east - b.west) * share;
  return {
    west: b.west - dLng,
    south: Math.max(-90, b.south - dLat),
    east: b.east + dLng,
    north: Math.min(90, b.north + dLat),
  };
}

export function boundsInside(inner: Box, outer: Box): boolean {
  return (
    inner.west >= outer.west &&
    inner.east <= outer.east &&
    inner.south >= outer.south &&
    inner.north <= outer.north
  );
}

export function viewBoxUrl(box: Box, zoom: number, me: string | null): string {
  const f = (n: number) => n.toFixed(5);
  const parts = [f(box.west), f(box.south), f(box.east), f(box.north)].join(",");
  const viewer = me && /^0x[0-9a-fA-F]{40}$/.test(me) ? `&me=${me.toLowerCase()}` : "";
  return `/api/hexes?bbox=${parts}&z=${zoom.toFixed(2)}${viewer}`;
}

/** Below this zoom the run map uses the thinned world list (worldPaint). */
export const CELL_PICK_BELOW_ZOOM = 8;

/** A cover that holds any view: the thinned world list is all of it. */
export const WHOLE_WORLD: Box = { west: -540, south: -90, east: 540, north: 90 };
