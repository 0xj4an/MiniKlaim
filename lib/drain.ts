/** Flag file ops/deploy.sh drops before replacing a container. See app/api/ready. */
export const DRAIN_FLAG = "/tmp/miniklaim-draining";

/**
 * Seconds after start a container is let in even without a warm world list.
 * Was 90; the list took 84 s at host load ~20 on 23 Dec 2026, so a slightly
 * worse start would have taken traffic before its map was ready. ops/deploy.sh
 * waits longer than this for the standby (WAIT_READY_S), so the longer
 * ceiling cannot stall or fail a deploy.
 */
export const COLD_MAX_S = 150;

export type Readiness = { ready: boolean; reason?: "draining" | "warming" };

export function readiness(input: {
  draining: boolean;
  warm: boolean;
  uptimeS: number;
}): Readiness {
  if (input.draining) return { ready: false, reason: "draining" };
  if (!input.warm && input.uptimeS < COLD_MAX_S) {
    return { ready: false, reason: "warming" };
  }
  return { ready: true };
}
