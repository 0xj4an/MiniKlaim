// Pure decisions behind the run summary and its share caption, safe to
// import from client components.

import type { TranslationKey } from "@/lib/i18nDict";
import type { ClaimResultRow } from "@/lib/runs/claimOutbox";
import { isMoveMode } from "@/lib/runs/moveMode";

/**
 * The distance a finished run shows. The phone's own figure drops distance
 * when GPS fixes are far apart, and the server measures the hex path
 * independently: in the 7 days to 17 Nov 2026 the phone reported less than
 * half of the server's path in 40 of 661 runs with blocks. The larger of the
 * two is the better figure, which is also what the server uses to label the
 * run's mode.
 */
export function shownDistanceMeters(
  clientMeters: number,
  serverMeters: number | null | undefined,
): number {
  const client = Number.isFinite(clientMeters) ? Math.max(0, clientMeters) : 0;
  const server =
    typeof serverMeters === "number" && Number.isFinite(serverMeters)
      ? Math.max(0, serverMeters)
      : 0;
  return Math.round(Math.max(client, server));
}

/**
 * What a finished run has worth sharing.
 *
 * The share row sits behind a finished claim, and a run with no new blocks
 * still gets a claim when the player has badges to collect. The caption was
 * always about blocks, so those players posted "Just captured 0 blocks":
 * 18 of 60 share taps in the 30 days to 17 Nov 2026, and four of the seven
 * public posts that mention the game. With no blocks the caption is about
 * the badges, and with neither there is nothing to share.
 */
export function shareKind(run: {
  hexesClaimed: number;
  badgeCount: number;
}): "blocks" | "badges" | "none" {
  if (run.hexesClaimed > 0) return "blocks";
  if (run.badgeCount > 0) return "badges";
  return "none";
}

/**
 * Why a run ended with no new block, from the capture status it finished in
 * (lib/runs/captureStatus). Null when the run did something (reinforced or
 * attacked), where the plain "nothing new to claim" line is the right one.
 */
export function emptyRunReason(
  captureState: string | null | undefined,
): "gps" | "repeat" | "owned" | "still" | null {
  if (captureState === "searching") return "gps";
  if (captureState === "repeat") return "repeat";
  if (captureState === "owned") return "owned";
  if (captureState === "ready") return "still";
  return null;
}

/**
 * Keeps the set of blocks this run lost for going faster than its mode, from
 * the claim answers as they arrive. Distinct blocks, so a resent batch adds
 * nothing, and only the two reasons that are about the mode: a GPS jump or a
 * flight is not "too fast for walking". A block that counts on a later pass
 * leaves the set.
 */
export function noteTooFast(
  dropped: Set<string>,
  rows: readonly ClaimResultRow[],
): void {
  for (const row of rows) {
    if (!row.h3) continue;
    const reason = row.rejected?.reason;
    if (reason === "too-fast-on-foot" || reason === "too-fast-for-mode") {
      dropped.add(row.h3);
    } else if (!row.rejected) {
      dropped.delete(row.h3);
    }
  }
}

/**
 * The line that says how many blocks the speed checks dropped, or null when
 * they dropped none. The mode is the one the player picked, never the run's
 * label: finish relabels a fast walk as a car, and "too fast for car" would
 * be wrong.
 */
export function tooFastLine(run: {
  hexesTooFast?: number | null;
  declaredMode?: string | null;
}): { key: TranslationKey; count: number; modeKey: TranslationKey } | null {
  const count = run.hexesTooFast ?? 0;
  if (!(count > 0) || !isMoveMode(run.declaredMode)) return null;
  return {
    key: count === 1 ? "run.summary.tooFast.one" : "run.summary.tooFast",
    count,
    // "On foot" does not fit the sentence, so walking has its own words.
    modeKey:
      run.declaredMode === "foot"
        ? "run.summary.tooFast.foot"
        : `run.move.${run.declaredMode}`,
  };
}

/**
 * How long a run may sit without an accurate GPS fix before the screen says
 * so in a banner. The status line already says "finding GPS", and it was not
 * enough: in the 7 days to 17 Nov 2026, 20 runs spent more than five minutes
 * in that state and ended with nothing, and one player walked for 35 minutes
 * and then posted the result.
 */
export const GPS_STUCK_AFTER_MS = 120_000;

/**
 * What to tell a player about the block they are standing on, before they
 * start. A run started on a block already used today does nothing until the
 * player moves (one action per block per player per day), and they were not
 * told: in the 7 days to 17 Nov 2026, 169 runs of 67 players ended with no
 * blocks in the "repeat" state, 145 of them in under a minute. Without hex
 * strength the same happens on a block the player already owns.
 */
export function startSpot(input: {
  /** The block under the player, or null before the first fix. */
  here: string | null;
  /** Hex strength on: blocks take one action per player per day. */
  strength: boolean;
  usedToday: ReadonlySet<string>;
  mine: ReadonlySet<string>;
}): "used" | "owned" | null {
  if (!input.here) return null;
  if (input.strength) return input.usedToday.has(input.here) ? "used" : null;
  return input.mine.has(input.here) ? "owned" : null;
}

export type RunDropNotice = "run.footTooFast" | "run.modeTooFast" | "run.planeGroundFar";

/**
 * Which run-screen notice a claim answer calls for, from the rows it dropped:
 * too fast on foot, too fast for the picked mode (or flying without plane),
 * or in plane mode a ground block far from any airport (plane-ground-far,
 * B114). Speed comes first, since that is the one to fix. Null: none.
 */
export function runDropNotice(rows: readonly ClaimResultRow[]): RunDropNotice | null {
  let mode = false;
  let plane = false;
  for (const row of rows) {
    const reason = row.h3 ? row.rejected?.reason : undefined;
    if (reason === "too-fast-on-foot") return "run.footTooFast";
    if (reason === "too-fast-for-mode" || reason === "in-flight") mode = true;
    else if (reason === "plane-ground-far") plane = true;
  }
  return mode ? "run.modeTooFast" : plane ? "run.planeGroundFar" : null;
}
