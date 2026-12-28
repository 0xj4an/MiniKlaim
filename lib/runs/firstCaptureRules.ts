import { cellToLatLng, cellToParent, getResolution, greatCircleDistance, isValidCell } from "h3-js";
import { HEX_RESOLUTION } from "@/lib/map/config";
import { idleCeilingKmh } from "@/lib/runs/lateClaims";

/**
 * Guaranteed first capture (B104, spec equipo/planes/B104-first-capture.md,
 * T&S rules 2026-12-23). The phone sends no coordinates: with /finish of a
 * first run that captured nothing it sends the blocks its fixes fell in,
 * with their accuracy and time (`startCells`). The server checks them here,
 * uses them once and keeps none of them.
 *
 * `ms` is milliseconds since the run started, by the phone's own clock.
 * Phone clocks can be minutes or hours off, so a cell's time is never
 * compared with the server's clock, only with the run's length.
 */
export type StartCell = { h3: string; accuracyM: number; ms: number };

export const FIRST_CAPTURE = {
  maxCells: 20,
  minCells: 3,
  minSpanMs: 30_000,
  /**
   * The start fix must be this good. 100 m for the grant only (T&S
   * 2026-12-28, after 2 of 7 real first runs had no fix at 50 m); normal
   * captures keep their own accuracy rule. T&S compares the 50-100 m grants
   * on 12-30 and 01-06, so the fix's accuracy is stored with each grant.
   */
  goodAccuracyM: 100,
  rings: 2,
  recentDays: 7,
  /**
   * GPS jitter allowed between two fixes on top of the mode's speed: at
   * least this, or the two fixes' accuracies added, when that is more.
   */
  jitterM: 100,
  /** Slack on the run's length for when the phone and server marked the start. */
  clockSlackMs: 120_000,
} as const;

// H3 documentation example cells (res 9): scripted clients send these.
const DOC_CELLS = new Set(["8928308280fffff", "892f5a36663ffff"]);

export type SkipReason =
  | "not_first"
  | "fair_play"
  | "no_cells"
  | "too_few"
  | "too_short"
  | "no_fix"
  | "bad_cells"
  | "tripwire"
  | "owned_no_free"
  | "hex_recent"
  | "lost_race";

/** The list as the phone sent it, cleaned; null when there is none. */
export function parseStartCells(raw: unknown): StartCell[] | null {
  if (!Array.isArray(raw)) return null;
  const out: StartCell[] = [];
  for (const item of raw.slice(0, FIRST_CAPTURE.maxCells)) {
    if (!item || typeof item !== "object") continue;
    const { h3, accuracyM, ms } = item as Record<string, unknown>;
    if (typeof h3 !== "string" || typeof accuracyM !== "number" || typeof ms !== "number") continue;
    if (!Number.isFinite(accuracyM) || accuracyM < 0 || !Number.isFinite(ms)) continue;
    out.push({ h3: h3.toLowerCase(), accuracyM, ms });
  }
  return out;
}

const meters = (a: string, b: string) =>
  greatCircleDistance(cellToLatLng(a), cellToLatLng(b), "m");

/**
 * Whether the cells prove a phone stood somewhere during this run, and
 * which block is the start: the first one with a good enough fix.
 */
export function checkStartCells(
  cells: StartCell[] | null,
  run: { startedAt: Date; endedAt: Date; declaredMode: string | null },
): { ok: true; start: string; accuracyM: number } | { ok: false; reason: SkipReason } {
  if (!cells || cells.length === 0) return { ok: false, reason: "no_cells" };
  const longest = run.endedAt.getTime() - run.startedAt.getTime() + FIRST_CAPTURE.clockSlackMs;
  for (const c of cells) {
    if (!isValidCell(c.h3) || getResolution(c.h3) !== HEX_RESOLUTION) {
      return { ok: false, reason: "bad_cells" };
    }
    if (c.ms < 0 || c.ms > longest) return { ok: false, reason: "bad_cells" };
    if (DOC_CELLS.has(cellToParent(c.h3, 9))) return { ok: false, reason: "tripwire" };
  }
  const sorted = [...cells].sort((a, b) => a.ms - b.ms);
  if (sorted.length < FIRST_CAPTURE.minCells) return { ok: false, reason: "too_few" };
  if (sorted[sorted.length - 1].ms - sorted[0].ms < FIRST_CAPTURE.minSpanMs) {
    return { ok: false, reason: "too_short" };
  }
  const mps = idleCeilingKmh(run.declaredMode) / 3.6;
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1], sorted[i]];
    const dt = (b.ms - a.ms) / 1000;
    const jitter = Math.max(FIRST_CAPTURE.jitterM, a.accuracyM + b.accuracyM);
    if (meters(a.h3, b.h3) > mps * dt + jitter) {
      return { ok: false, reason: "bad_cells" };
    }
  }
  const good = sorted.find((c) => c.accuracyM <= FIRST_CAPTURE.goodAccuracyM);
  if (!good) return { ok: false, reason: "no_fix" };
  return { ok: true, start: good.h3, accuracyM: good.accuracyM };
}
