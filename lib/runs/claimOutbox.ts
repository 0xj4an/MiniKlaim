import { latLngToCell } from "h3-js";
import { interpolateHexIds } from "@/lib/map/hex";

// A fix older than this is a signal gap, not a path. Claim the hex the
// player is standing on. Do not draw the straight line between the two fixes.
export const GPS_GAP_STALE_SECONDS = 10;

// Middleware allows 30 writes a minute on /claim, then blocks the rest of
// the window. One upload every 2.5s stays at 24 per minute.
export const CLAIM_FLUSH_MS = 2500;

// One POST can carry many hexes. Cap the body so a long offline stretch
// does not turn into a single huge request.
export const CLAIM_BATCH_MAX = 100;

const RETRY_MAX_MS = 15_000;
const RATE_MAX_MS = 60_000;

// A claim that has not answered in this long is given up and sent again.
// Without a limit one upload sat for 361 s on a dead connection (12 Nov
// 2026), and nothing else can go up while one is in flight. It was 20 s:
// in the 48 h to 17 Nov 2026 that cut 59 uploads of 16 players, and in 9
// of 11 the server did finish, in up to 34 s, so the phone gave up on a
// batch that was being saved and showed an error for it. Sending it again
// costs nothing (the server answers "repeat"), but the error was the
// player's to see.
export const CLAIM_TIMEOUT_MS = 45_000;
export type QueuedHex = {
  h3: string;
  distanceMeters: number;
  accuracy?: number;
  /**
   * Plane runs only (B025b): the height the phone reported, in metres, and
   * its accuracy when known, so the server can compare it with the matched
   * aircraft. Absent on every other run and on phones that give none.
   */
  altitude?: number;
  altitudeAccuracy?: number;
  /** When the phone crossed it, epoch ms. Old queues do not have it. */
  at?: number;
};

/** A finite number rounded to whole metres, or nothing. */
function metres(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? Math.round(v) : undefined;
}

/**
 * The altitude fields for a queued block, from the phone's fix. Only a plane
 * run sends them; a missing or non-numeric altitude sends nothing.
 */
export function altitudeFields(
  plane: boolean,
  altitude: number | null | undefined,
  altitudeAccuracy: number | null | undefined,
): { altitude?: number; altitudeAccuracy?: number } {
  if (!plane) return {};
  const alt = metres(altitude);
  if (alt === undefined) return {};
  const acc = metres(altitudeAccuracy);
  return acc !== undefined && acc >= 0 ? { altitude: alt, altitudeAccuracy: acc } : { altitude: alt };
}

/**
 * The body of one upload. Each block says how long it has waited, so the
 * server can time a late batch by when it was crossed and not by when the
 * signal came back. An age, not a time: the phone's clock may be wrong.
 */
export function claimPayload(
  batch: QueuedHex[],
  now: number,
): {
  hexes: Array<{
    h3: string;
    distanceMeters?: number;
    accuracy?: number;
    altitude?: number;
    altitudeAccuracy?: number;
    ageMs?: number;
  }>;
} {
  return {
    hexes: batch.map((item) => ({
      h3: item.h3,
      ...(item.distanceMeters > 0 ? { distanceMeters: item.distanceMeters } : {}),
      ...(typeof item.accuracy === "number" ? { accuracy: item.accuracy } : {}),
      ...(typeof item.altitude === "number" ? { altitude: item.altitude } : {}),
      ...(typeof item.altitudeAccuracy === "number"
        ? { altitudeAccuracy: item.altitudeAccuracy }
        : {}),
      ...(typeof item.at === "number" ? { ageMs: Math.max(0, now - item.at) } : {}),
    })),
  };
}

export type ClaimResultRow = {
  h3: string;
  alreadyOwned?: boolean;
  rejected?: { reason: string; detail?: string };
  /** Hex strength: new, capture, reinforce, attack or repeat. */
  action?: string;
  /** Block level after this pass, 1-10. */
  strength?: number;
};

/**
 * What one accepted result row means for the run screen. Rows without
 * `action` come from a server with hex strength off and keep the old rule.
 */
export function claimRowView(row: ClaimResultRow): {
  /** A block this run now owns that it did not before. */
  captured: boolean;
  /** The block belongs to the player after this pass. */
  ownedAfter: boolean;
  reinforced: boolean;
  attacked: boolean;
} {
  if (!row.action) {
    return {
      captured: row.alreadyOwned !== true,
      ownedAfter: true,
      reinforced: false,
      attacked: false,
    };
  }
  const captured = row.action === "new" || row.action === "capture";
  return {
    captured,
    ownedAfter:
      captured ||
      row.action === "reinforce" ||
      (row.action === "repeat" && row.alreadyOwned === true),
    reinforced: row.action === "reinforce",
    attacked: row.action === "attack",
  };
}

export type ClaimOutcome =
  | { kind: "ok"; results: ClaimResultRow[] }
  | { kind: "rate"; retryAfterMs: number }
  | { kind: "ended" }
  | { kind: "retry" };

/** Drop hexes this player already owns. The caller keeps their distance. */
export function withoutOwned(ids: string[], owned: ReadonlySet<string>): string[] {
  if (owned.size === 0) return ids;
  const out: string[] = [];
  for (const id of ids) {
    if (!id || owned.has(id)) continue;
    out.push(id);
  }
  return out;
}

export function addHexes(items: QueuedHex[], incoming: QueuedHex[]): QueuedHex[] {
  if (incoming.length === 0) return items;
  const seen = new Set(items.map((item) => item.h3));
  const next = items.slice();
  for (const item of incoming) {
    if (!item.h3 || seen.has(item.h3)) continue;
    seen.add(item.h3);
    next.push(item);
  }
  return next;
}

export function flushDelay(
  lastFlushAt: number,
  now: number,
  flushMs = CLAIM_FLUSH_MS,
): number {
  const elapsed = now - lastFlushAt;
  return elapsed >= flushMs ? 0 : flushMs - elapsed;
}

export function takeBatch(
  items: QueuedHex[],
  max = CLAIM_BATCH_MAX,
): { batch: QueuedHex[]; rest: QueuedHex[] } {
  if (items.length <= max) return { batch: items, rest: [] };
  return { batch: items.slice(0, max), rest: items.slice(max) };
}

export function applyHttp(
  items: QueuedHex[],
  sentIds: string[],
  outcome: ClaimOutcome,
  failures: number,
): {
  items: QueuedHex[];
  newly: number;
  /** How many of `newly` were taken from another player. */
  stolen: number;
  reinforced: number;
  attacked: number;
  /** The level each attacked block was left at, one entry per block. */
  attackLeft: number[];
  /** Blocks the player had already acted on today, so the pass did nothing. */
  repeated: number;
  retryMs: number | null;
  failures: number;
} {
  const none = {
    newly: 0,
    stolen: 0,
    reinforced: 0,
    attacked: 0,
    attackLeft: [] as number[],
    repeated: 0,
  };
  if (outcome.kind === "ended") {
    return { items: [], ...none, retryMs: null, failures: 0 };
  }
  if (outcome.kind === "rate") {
    const wait = Number.isFinite(outcome.retryAfterMs) ? outcome.retryAfterMs : 2000;
    const retryMs = Math.min(RATE_MAX_MS, Math.max(1000, wait));
    return { items, ...none, retryMs, failures: failures + 1 };
  }
  if (outcome.kind === "retry") {
    const retryMs = Math.min(RETRY_MAX_MS, CLAIM_FLUSH_MS * Math.max(1, failures + 1));
    return { items, ...none, retryMs, failures: failures + 1 };
  }
  const answered = new Set(outcome.results.map((row) => row.h3));
  const sent = new Set(sentIds);
  const next = items.filter((item) => !sent.has(item.h3) || !answered.has(item.h3));
  let newly = 0;
  let reinforced = 0;
  let attacked = 0;
  let repeated = 0;
  let stolen = 0;
  const attackLeft: number[] = [];
  for (const row of outcome.results) {
    if (!sent.has(row.h3) || row.rejected) continue;
    if (row.action === "repeat") repeated += 1;
    const view = claimRowView(row);
    if (view.captured) newly += 1;
    if (row.action === "capture") stolen += 1;
    if (view.reinforced) reinforced += 1;
    if (view.attacked) {
      attacked += 1;
      if (typeof row.strength === "number" && row.strength > 0) {
        attackLeft.push(row.strength);
      }
    }
  }
  return {
    items: next,
    newly,
    stolen,
    reinforced,
    attacked,
    attackLeft,
    repeated,
    retryMs: next.length > 0 ? CLAIM_FLUSH_MS : null,
    failures: 0,
  };
}

/**
 * Which crossed hexes to queue. With hex strength on, own blocks are sent
 * too (passing them reinforces), once per run; the server applies the
 * once-a-day rule. Off, own blocks are dropped as before.
 */
export function hexesToQueue(
  ids: string[],
  owned: ReadonlySet<string>,
  passedThisRun: ReadonlySet<string>,
  strengthOn: boolean,
): string[] {
  if (!strengthOn) return withoutOwned(ids, owned);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || passedThisRun.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function parseQueue(raw: string | null): QueuedHex[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: QueuedHex[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== "object") continue;
      const h3 = (row as { h3?: unknown }).h3;
      if (typeof h3 !== "string" || h3.length === 0) continue;
      const distance = (row as { distanceMeters?: unknown }).distanceMeters;
      const accuracy = (row as { accuracy?: unknown }).accuracy;
      const at = (row as { at?: unknown }).at;
      const altitude = metres((row as { altitude?: unknown }).altitude);
      const altitudeAccuracy = metres((row as { altitudeAccuracy?: unknown }).altitudeAccuracy);
      out.push({
        h3,
        distanceMeters: typeof distance === "number" && distance > 0 ? distance : 0,
        ...(typeof accuracy === "number" && Number.isFinite(accuracy)
          ? { accuracy }
          : {}),
        ...(altitude !== undefined ? { altitude } : {}),
        ...(altitude !== undefined && altitudeAccuracy !== undefined && altitudeAccuracy >= 0
          ? { altitudeAccuracy }
          : {}),
        ...(typeof at === "number" && Number.isFinite(at) && at > 0 ? { at } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function queueStorageKey(runId: string): string {
  return `miniklaim.claimQueue.${runId}`;
}

/**
 * Set by the run page when the server answers 409 mid-run: the server
 * closed this run (an auto-close of an idle run, or a finish on another
 * device) and the queue was left to the sweep. The sweep reports it with a
 * drop and removes it with the queue (B091).
 */
export function serverClosedKey(runId: string): string {
  return `miniklaim.runServerClosed.${runId}`;
}

/** Minutes since the oldest stamped block in a queue; null if none is stamped. */
export function queueAgeMin(items: readonly QueuedHex[], now: number): number | null {
  let oldest: number | null = null;
  for (const item of items) {
    if (typeof item.at === "number" && (oldest === null || item.at < oldest)) oldest = item.at;
  }
  return oldest === null ? null : Math.max(0, Math.round((now - oldest) / 60_000));
}

/**
 * Hexes to store for one GPS fix.
 * A fresh pair of fixes keeps the cells between them, because those pings
 * are a few seconds apart and the player did cross them.
 * A stale gap stores only the cell under the new fix. The missing time is
 * not filled with a straight line.
 */
export function hexesForSegment(
  from: { lat: number; lng: number } | null,
  to: { lat: number; lng: number },
  gapSeconds: number,
  resolution: number,
): string[] {
  const end = latLngToCell(to.lat, to.lng, resolution);
  if (!from || gapSeconds > GPS_GAP_STALE_SECONDS) return [end];
  const crossed = interpolateHexIds(from.lat, from.lng, to.lat, to.lng, resolution);
  return crossed.length > 0 ? crossed : [end];
}
