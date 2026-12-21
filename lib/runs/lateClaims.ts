import { CAPTURE_MAX_KMH, MAX_QUEUE_AGE_MS } from "@/lib/runs/movementGuard";
import { DECLARED_MAX_KMH, UNDECLARED_MAX_KMH, isMoveMode } from "@/lib/runs/moveMode";

/**
 * Blocks the phone still had queued when a run ended (finish with a slow
 * network, or the server closing an idle run) may land late. Crossing times
 * are the phone's word, so the window must not become a way to backdate
 * blocks: a time window, a crossing limit, a count cap, and the normal
 * movement guard continuing the run's own chain.
 */

/** Late blocks are taken this long after the run ended (or was closed). */
export const LATE_WINDOW_MS = MAX_QUEUE_AGE_MS;
/** The only slack after a finish for a block's crossing time. */
export const LATE_CROSSING_SLACK_MS = 2 * 60_000;
/** Most late blocks any run may take, whatever the phone declares. */
export const LATE_MAX_BLOCKS = 5_000;
/** Distance between neighbouring H3 res-12 blocks, metres (centre to centre). */
export const BLOCK_STEP_M = 17;

export type LateRun = {
  endedAt: Date;
  autoClosedAt: Date | null;
  lastClaimAt: Date | null;
  startedAt: Date;
  declaredMode: string | null;
  lateAllowance: number | null;
  lateClaims: number;
};

export type LateVerdict =
  | { ok: true; remaining: number; limitAt: Date }
  | { ok: false; reason: "window" | "cap" };

/** When the run stopped taking blocks: the auto-close, or the end. */
export function lateEnd(run: Pick<LateRun, "endedAt" | "autoClosedAt">): Date {
  return run.autoClosedAt && run.autoClosedAt > run.endedAt ? run.autoClosedAt : run.endedAt;
}

/** Speed bound used for the idle-gap cap: the mode's ceiling, finite. */
export function idleCeilingKmh(mode: string | null): number {
  const ceiling = isMoveMode(mode) ? DECLARED_MAX_KMH[mode] : UNDECLARED_MAX_KMH;
  return Number.isFinite(ceiling) ? ceiling : CAPTURE_MAX_KMH;
}

/**
 * Blocks a run closed by the server could plausibly have crossed while it
 * was quiet: the idle gap at the declared mode's ceiling. Computed once, at
 * the close (lib/runs/autoClose.ts stamps it into late_allowance), because
 * every late batch moves last_claim_at and a gap measured from it would
 * shrink while the queue drains.
 */
export function idleGapCap(run: Pick<LateRun, "autoClosedAt" | "lastClaimAt" | "startedAt" | "declaredMode">): number {
  if (!run.autoClosedAt) return 0;
  const from = run.lastClaimAt ?? run.startedAt;
  const hours = Math.max(0, run.autoClosedAt.getTime() - from.getTime()) / 3_600_000;
  return Math.min(LATE_MAX_BLOCKS, Math.ceil((hours * idleCeilingKmh(run.declaredMode) * 1000) / BLOCK_STEP_M));
}

/**
 * How many late blocks the run may take in all: late_allowance, which is
 * the queue the phone declared at /finish, or for a run the server closed
 * the idle-gap cap stamped at the close. Never recomputed from the live row.
 */
export function lateCap(run: LateRun): number {
  return Math.min(LATE_MAX_BLOCKS, Math.max(0, run.lateAllowance ?? 0));
}

/** May an ended run take a late batch now, and how many blocks of it? */
export function lateVerdict(run: LateRun, now: Date): LateVerdict {
  const end = lateEnd(run);
  if (now.getTime() - end.getTime() > LATE_WINDOW_MS) return { ok: false, reason: "window" };
  const remaining = lateCap(run) - run.lateClaims;
  if (remaining <= 0) return { ok: false, reason: "cap" };
  // A run the server closed: blocks crossed up to the close. A finished
  // run: up to the finish, plus a little slack.
  const limitAt = run.autoClosedAt ? end : new Date(end.getTime() + LATE_CROSSING_SLACK_MS);
  return { ok: true, remaining, limitAt };
}

/**
 * Every block of a late batch must have been crossed after the run's last
 * block and no later than `limitAt`. Crossing time is now - ageMs; a block
 * without an age counts as crossed now.
 */
export function lateCrossingsOk(params: {
  ages: ReadonlyArray<unknown>;
  now: Date;
  lastAt: Date;
  limitAt: Date;
}): boolean {
  const t = params.now.getTime();
  for (const age of params.ages) {
    const a = typeof age === "number" && Number.isFinite(age) && age >= 0 ? age : 0;
    const crossed = t - a;
    if (crossed <= params.lastAt.getTime() || crossed > params.limitAt.getTime()) return false;
  }
  return true;
}

/** The pending queue size a phone declares at /finish, bounded. Null when absent or not a count. */
export function declaredPending(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) return null;
  return Math.min(raw, LATE_MAX_BLOCKS);
}
