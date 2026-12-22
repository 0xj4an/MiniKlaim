// Pure rule: which runs count for the vehicle-range badges. No db import,
// so it is unit-tested on its own (checkedRuns.ts does the read).
import { DECLARED_MAX_KMH, GROUND_PLANE_MAX_KMH } from "@/lib/runs/moveMode";

/**
 * When the B024 speed ceilings went live (release 690edc0, deployed
 * 2026-12-22 03:28Z; rounded up). From then on every mode has a ceiling while
 * capturing, so a run's blocks are already trimmed when they are saved.
 */
export const B024_LIVE_AT = new Date("2026-12-22T03:30:00Z");

/**
 * Before B024 these declared modes were captured with no ground ceiling: train
 * and plane skipped the check, horse had none. Every other mode was checked
 * while capturing, so its blocks were trimmed already.
 */
const CEILING_BEFORE_B024_MISSING: Record<string, number> = {
  train: DECLARED_MAX_KMH.train,
  plane: GROUND_PLANE_MAX_KMH,
  horse: DECLARED_MAX_KMH.horse,
};

export type RunForCheck = {
  startedAt: Date;
  declaredMode: string | null;
  maxSustainedKmh: number | null;
  airborne: boolean;
  flightProof: unknown;
};

/**
 * True when the run's blocks and distance went through the speed ceilings it
 * would face today (T&S 2026-12-21: the vehicle badges read trimmed runs, not
 * a list of players). That holds for every run since B024; for an older run
 * unless it was declared train, plane or horse and moved faster than today's
 * ceiling for that mode. A declared flight with an aircraft proof counts: its
 * airborne blocks were matched against real air traffic.
 */
export function isCheckedRun(r: RunForCheck): boolean {
  if (r.startedAt.getTime() >= B024_LIVE_AT.getTime()) return true;
  const ceiling = r.declaredMode ? CEILING_BEFORE_B024_MISSING[r.declaredMode] : undefined;
  if (ceiling === undefined) return true;
  if (r.airborne && r.flightProof != null) return true;
  if (r.maxSustainedKmh == null) return true;
  return r.maxSustainedKmh <= ceiling;
}
