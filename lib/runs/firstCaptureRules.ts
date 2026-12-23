import { cellToLatLng, cellToParent, getResolution, greatCircleDistance, isValidCell } from "h3-js";
import { HEX_RESOLUTION } from "@/lib/map/config";
import { idleCeilingKmh } from "@/lib/runs/lateClaims";

/**
 * Guaranteed first capture (B104, spec equipo/planes/B104-first-capture.md,
 * T&S rules 2026-12-23). The phone sends no coordinates: with /finish of a
 * first run that captured nothing it sends the blocks its fixes fell in,
 * with their accuracy and time (`startCells`). The server checks them here,
 * uses them once and keeps none of them.
 */
export type StartCell = { h3: string; accuracyM: number; t: number };

export const FIRST_CAPTURE = {
  maxCells: 20,
  minCells: 3,
  minSpanMs: 30_000,
  goodAccuracyM: 50,
  rings: 2,
  recentDays: 7,
  /** GPS jitter allowed between two fixes on top of the mode's speed. */
  jitterM: 100,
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
    const { h3, accuracyM, t } = item as Record<string, unknown>;
    if (typeof h3 !== "string" || typeof accuracyM !== "number" || typeof t !== "number") continue;
    if (!Number.isFinite(accuracyM) || accuracyM < 0 || !Number.isFinite(t)) continue;
    out.push({ h3: h3.toLowerCase(), accuracyM, t });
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
): { ok: true; start: string } | { ok: false; reason: SkipReason } {
  if (!cells || cells.length === 0) return { ok: false, reason: "no_cells" };
  const from = run.startedAt.getTime();
  const to = run.endedAt.getTime();
  for (const c of cells) {
    if (!isValidCell(c.h3) || getResolution(c.h3) !== HEX_RESOLUTION) {
      return { ok: false, reason: "bad_cells" };
    }
    if (c.t < from || c.t > to) return { ok: false, reason: "bad_cells" };
    if (DOC_CELLS.has(cellToParent(c.h3, 9))) return { ok: false, reason: "tripwire" };
  }
  const sorted = [...cells].sort((a, b) => a.t - b.t);
  if (sorted.length < FIRST_CAPTURE.minCells) return { ok: false, reason: "too_few" };
  if (sorted[sorted.length - 1].t - sorted[0].t < FIRST_CAPTURE.minSpanMs) {
    return { ok: false, reason: "too_short" };
  }
  const mps = idleCeilingKmh(run.declaredMode) / 3.6;
  for (let i = 1; i < sorted.length; i++) {
    const dt = (sorted[i].t - sorted[i - 1].t) / 1000;
    if (meters(sorted[i - 1].h3, sorted[i].h3) > mps * dt + FIRST_CAPTURE.jitterM) {
      return { ok: false, reason: "bad_cells" };
    }
  }
  const good = sorted.find((c) => c.accuracyM <= FIRST_CAPTURE.goodAccuracyM);
  if (!good) return { ok: false, reason: "no_fix" };
  return { ok: true, start: good.h3 };
}
