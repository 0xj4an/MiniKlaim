/** Flag file ops/deploy.sh drops before replacing a container. See app/api/ready. */
export const DRAIN_FLAG = "/tmp/miniklaim-draining";

/**
 * Seconds after start a container is let in when its world list warm gave
 * up (the read failed, say with the database down), so a bad start never
 * keeps both containers out. Was 90; the list took 84 s at host load ~20 on
 * 23 Dec 2026.
 */
export const COLD_MAX_S = 150;

/**
 * Seconds after start a container is let in while its warm is still
 * running. A slow warm is not a failed one: under deploy load the warm took
 * 90 s with the leaderboard and the collection (28 Dec 2026), and a ceiling
 * of COLD_MAX_S for it would let players in before it ends. ops/deploy.sh
 * waits longer than this for the standby (WAIT_READY_S).
 */
export const COLD_HARD_MAX_S = 300;

export type Readiness = {
  ready: boolean;
  reason?: "draining" | "warming";
  /** Why a ready container is ready: its list is warm, or a ceiling passed. */
  via?: "warm" | "failed-ceiling" | "ceiling";
};

export function readiness(input: {
  draining: boolean;
  warm: boolean;
  /** The warm gave up: let it in after COLD_MAX_S instead of COLD_HARD_MAX_S. */
  failed?: boolean;
  uptimeS: number;
}): Readiness {
  if (input.draining) return { ready: false, reason: "draining" };
  if (input.warm) return { ready: true, via: "warm" };
  const ceiling = input.failed ? COLD_MAX_S : COLD_HARD_MAX_S;
  if (input.uptimeS < ceiling) return { ready: false, reason: "warming" };
  return { ready: true, via: input.failed ? "failed-ceiling" : "ceiling" };
}
