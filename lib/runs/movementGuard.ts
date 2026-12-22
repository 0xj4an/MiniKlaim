import { cellToLatLng, greatCircleDistance, isValidCell } from "h3-js";

/**
 * Server-side check that a run's captures follow a path a phone could
 * actually travel. Until now the claim route trusted whatever hexes the
 * client sent, so a scripted client or a GPS spoofer could claim hundreds of
 * blocks without moving (one run on 13 Oct: 122 blocks, 2 m travelled).
 *
 * Each batch is walked in order from the last accepted capture of the run.
 * The path length (hex centre to hex centre) must fit what ROAD_SPEED_KMH
 * allows in the time since that capture, plus SLACK_METERS for GPS noise and
 * the hex size.
 *
 * Trains and planes are allowed (they are labelled, not blocked). A path
 * faster than road speed is accepted up to MAX_SPEED_KMH (airliner ground
 * speed with tailwind) only while it runs fairly straight: path length at
 * most STRAIGHT_RATIO times the straight-line distance covered. Real fast
 * travel is close to a line; a spoofer claiming a cloud of blocks around
 * one spot is not.
 *
 * The first hex that does not fit, and every hex after it in the batch, is
 * rejected; the run's position stays at the last good hex.
 */
export const ROAD_SPEED_KMH = 130;
export const MAX_SPEED_KMH = 1300;
export const STRAIGHT_RATIO = 1.5;
export const SLACK_METERS = 120;
const ROAD_MPS = ROAD_SPEED_KMH / 3.6;
const MAX_MPS = MAX_SPEED_KMH / 3.6;

export type ChainResult = {
  accepted: string[];
  rejected: string[];
  /** Path length of the accepted hexes, metres. */
  meters: number;
  /** Where the run is now: last accepted hex, or the previous one. */
  endH3: string | null;
};

export function hexDistanceMeters(a: string, b: string): number {
  if (a === b) return 0;
  return greatCircleDistance(cellToLatLng(a), cellToLatLng(b), "m");
}

export function checkChain(params: {
  lastH3: string | null;
  lastAt: Date;
  now: Date;
  hexes: string[];
}): ChainResult {
  const dtSec = Math.max(1, (params.now.getTime() - params.lastAt.getTime()) / 1000);
  const roadAllowed = ROAD_MPS * dtSec + SLACK_METERS;
  const maxAllowed = MAX_MPS * dtSec + SLACK_METERS;
  const accepted: string[] = [];
  const rejected: string[] = [];
  let from = params.lastH3 && isValidCell(params.lastH3) ? params.lastH3 : null;
  let origin = from;
  let meters = 0;
  let broken = false;
  for (const h of params.hexes) {
    if (broken || !isValidCell(h)) {
      rejected.push(h);
      continue;
    }
    if (!origin) origin = h;
    const step = from ? hexDistanceMeters(from, h) : 0;
    const path = meters + step;
    const fits =
      path <= roadAllowed ||
      (path <= maxAllowed &&
        path <= STRAIGHT_RATIO * hexDistanceMeters(origin, h) + SLACK_METERS);
    if (!fits) {
      broken = true;
      rejected.push(h);
      continue;
    }
    meters = path;
    accepted.push(h);
    from = h;
  }
  return { accepted, rejected, meters, endH3: from };
}

/**
 * When the batch was crossed, as far as the server will believe it.
 *
 * The guard used to time every batch by its arrival. That holds while the
 * phone uploads as it goes, and breaks the moment it cannot: with no signal
 * the blocks wait on the phone, and when the signal returns they go up 100
 * at a time, 2.5 s apart. The first batch was judged against the whole
 * outage and passed. The second carried the next kilometre and was judged
 * against 2.5 s, so it was "too fast" and dropped for good. Measured on two
 * runs in Mumbai: 11 Nov 2026, 288 s without an upload, then 44 blocks
 * (about 700 m) rejected; 12 Nov, 515 s, then 167 blocks (about 2.9 km).
 * Those are the holes players see in a route they did drive.
 *
 * Each block now travels with how long it waited on the phone, and the
 * batch is timed at its newest block. The age is relative, so the phone's
 * clock does not matter.
 *
 * The answer is clamped between the run's previous position time and now,
 * so the times a run can claim still add up to no more than the time that
 * really passed: a client that lies about ages only moves allowance from
 * one batch to another, and a batch with no ages is timed at arrival, as
 * before.
 */
export const MAX_QUEUE_AGE_MS = 6 * 3_600_000;

export function crossedAt(params: {
  now: Date;
  lastAt: Date;
  ages: ReadonlyArray<unknown>;
}): Date {
  let newest: number | null = null;
  for (const age of params.ages) {
    if (typeof age !== "number" || !Number.isFinite(age) || age < 0) continue;
    const capped = Math.min(age, MAX_QUEUE_AGE_MS);
    if (newest === null || capped < newest) newest = capped;
  }
  if (newest === null) return params.now;
  const at = params.now.getTime() - newest;
  return new Date(Math.min(params.now.getTime(), Math.max(params.lastAt.getTime(), at)));
}

/**
 * Blocks crossed in the air do not count. A plane in flight keeps moving the
 * run's position (so the next batch is checked from there) but its blocks
 * are not captured. A flight then keeps only the blocks at the airports,
 * where the plane boards, taxis and lands. Trains (up to ~250 km/h) count.
 *
 * Speed is measured over a window of at least AIR_WINDOW_MIN_SEC, never
 * between two batches. Batches arrive ~2.5 s apart by server clock, but the
 * phone hands GPS fixes over in bursts (iOS WebViews especially), so one
 * batch can hold 15 s of driving and land a second after the previous one.
 * Per-batch speed then read a car at 60 km/h as 400-800 km/h and dropped
 * its blocks (18 Oct, MINIKLAIM-12). Over 30 s or more the bursts average
 * out; a real flight stays far above the threshold.
 *
 * The anchor is where the window starts. It moves to the run's position once
 * the window passes AIR_WINDOW_RESET_SEC. Between measurements (window under
 * AIR_WINDOW_MIN_SEC) the last decision holds.
 */
export const CAPTURE_MAX_KMH = 250;
export const AIR_WINDOW_MIN_SEC = 30;
export const AIR_WINDOW_RESET_SEC = 90;
/**
 * Inside the first window there is no speed yet, and until 11 Dec 2026 the
 * run was simply treated as on the ground: a flight that started its run in
 * the air kept every block of its first 30 s (one run: 228 blocks in 30 s).
 * The window still decides speed, but distance alone can decide earlier: no
 * capture speed covers more straight line than CAPTURE_MAX_KMH allows over
 * the time elapsed, with that time never counted below AIR_BURST_SEC, the
 * most driving one GPS burst has carried (MINIKLAIM-12, 18 Oct: ~15 s).
 */
export const AIR_BURST_SEC = 15;

export type AirState = {
  anchorH3: string | null;
  anchorAt: Date | null;
  airborne: boolean;
  /** Server hex path of the run at the anchor, metres. */
  anchorMeters?: number | null;
};

export function airborneStep(params: {
  state: AirState;
  /** The run's position after this batch. */
  endH3: string | null;
  now: Date;
  /** The run's server hex path after this batch, metres. */
  pathMeters?: number;
  /**
   * Where the window opens when the run has no anchor yet (its first
   * batch): the batch's first block, at the server's run start time, with
   * the path before the batch. Until 21 Dec 2026 the first batch only set
   * the anchor and was never measured, so a run's first upload captured at
   * any speed (B024: 107 blocks at 280 km/h on a moto). The start time is
   * the server's, so client ages can only lengthen the window and lower the
   * speed, never raise it.
   */
  start?: { h3: string | undefined; at: Date; meters: number };
}): AirState & {
  kmh: number | null;
  pathKmh: number | null;
  early?: boolean;
  earlyKmh?: number;
} {
  const { endH3, now } = params;
  let { state } = params;
  const path = params.pathMeters ?? null;
  if (!endH3 || !isValidCell(endH3)) return { ...state, kmh: null, pathKmh: null };
  if (!state.anchorH3 || !state.anchorAt || !isValidCell(state.anchorH3)) {
    const start = params.start;
    if (!start?.h3 || !isValidCell(start.h3) || start.at.getTime() > now.getTime()) {
      return { anchorH3: endH3, anchorAt: now, airborne: false, anchorMeters: path, kmh: null, pathKmh: null };
    }
    state = { anchorH3: start.h3, anchorAt: start.at, airborne: false, anchorMeters: start.meters };
  }
  const windowSec = (now.getTime() - state.anchorAt.getTime()) / 1000;
  if (windowSec < AIR_WINDOW_MIN_SEC) {
    const reach =
      (CAPTURE_MAX_KMH / 3.6) * Math.max(Math.max(0, windowSec), AIR_BURST_SEC);
    const span = Math.max(0, hexDistanceMeters(state.anchorH3, endH3) - SLACK_METERS);
    // A lower bound for the declared-mode check: the straight line so far,
    // as if the whole window had already passed.
    const earlyKmh = (span / AIR_WINDOW_MIN_SEC) * 3.6;
    if (!state.airborne && span > reach) {
      return { ...state, airborne: true, kmh: null, pathKmh: null, early: true, earlyKmh };
    }
    return { ...state, kmh: null, pathKmh: null, earlyKmh };
  }
  // Sustained speed along the path (streets bend): feeds the run's label.
  const pathKmh =
    path !== null && typeof state.anchorMeters === "number"
      ? (Math.max(0, path - state.anchorMeters) / windowSec) * 3.6
      : null;
  // Straight line, less the hex size and GPS noise. A flight is straight; a
  // car's zigzag only makes this smaller.
  const meters = Math.max(0, hexDistanceMeters(state.anchorH3, endH3) - SLACK_METERS);
  const kmh = (meters / windowSec) * 3.6;
  const airborne = kmh > CAPTURE_MAX_KMH;
  const reset = windowSec >= AIR_WINDOW_RESET_SEC;
  return {
    anchorH3: reset ? endH3 : state.anchorH3,
    anchorAt: reset ? now : state.anchorAt,
    anchorMeters: reset ? path : (state.anchorMeters ?? null),
    airborne,
    kmh,
    pathKmh,
  };
}

/**
 * A run's first capture has no position to check against inside the run,
 * so it is checked against where the player's previous run left off: a new
 * run cannot start further away than MAX_SPEED_KMH allows since then. This
 * stops GPS teleports between runs while letting someone who flew play on
 * landing.
 *
 * Returns true when the first hex is reachable. No previous capture means
 * nothing to check.
 */
export function reachableFromPrevious(params: {
  prevH3: string | null;
  prevAt: Date | null;
  now: Date;
  firstH3: string | undefined;
}): boolean {
  const { prevH3, prevAt, now, firstH3 } = params;
  if (!prevH3 || !prevAt || !firstH3) return true;
  if (!isValidCell(prevH3) || !isValidCell(firstH3)) return true;
  const gapSec = Math.max(1, (now.getTime() - prevAt.getTime()) / 1000);
  return hexDistanceMeters(prevH3, firstH3) <= MAX_MPS * gapSec + SLACK_METERS;
}

/**
 * The hex path of a run must roughly match the distance the phone's GPS
 * reported. Hex centres zigzag, so the path can run longer, but not by more
 * than PATH_RATIO plus PATH_SLACK_METERS. A client that submits blocks while
 * reporting it barely moved is not a phone walking around.
 */
export const PATH_RATIO = 3;
export const PATH_SLACK_METERS = 300;

export function pathFitsReported(serverMeters: number, reportedMeters: number): boolean {
  return serverMeters <= Math.max(0, reportedMeters) * PATH_RATIO + PATH_SLACK_METERS;
}
