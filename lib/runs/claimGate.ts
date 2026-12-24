import { msFromEnv } from "@/lib/deadline";
import { processShared } from "@/lib/processShared";

/**
 * A per-container limit on claim batches running at once.
 *
 * On 24 Dec 2026 at 16:56Z about 290 batches a minute reached one container
 * while a settle pass was starting. Every batch took a pool connection, the
 * pool (10) filled, and every other route waited behind it: pool waits of 2 s,
 * an event loop p99 of 4 s and API p95 of 14 s with the host calm. With a
 * gate, a burst queues here instead, and other routes keep their connections.
 *
 * A waiting batch never fails: after `maxWaitMs` it runs anyway, one past the
 * limit, so its answer still comes well before the proxy's 30 s cut. Shared
 * through globalThis so every route chunk sees the same gate.
 */
export type ClaimGate = {
  /** Runs `task` when a slot is free (or the wait ran out). */
  run<T>(
    task: () => Promise<T>,
    onWaited?: (ms: number, forced: boolean) => void,
  ): Promise<T>;
  active(): number;
  queued(): number;
};

export function createClaimGate(
  limit: number,
  maxWaitMs: number,
  now: () => number = () => performance.now(),
): ClaimGate {
  let running = 0;
  const waiting: { wake: () => void }[] = [];
  return {
    async run(task, onWaited) {
      if (running < limit) {
        running++;
      } else {
        const start = now();
        // The slot is counted for us by whoever wakes us, or by us on timeout.
        const forced = await new Promise<boolean>((resolve) => {
          const entry = {
            wake: () => {
              clearTimeout(timer);
              resolve(false);
            },
          };
          const timer = setTimeout(() => {
            const i = waiting.indexOf(entry);
            if (i >= 0) waiting.splice(i, 1);
            running++;
            resolve(true);
          }, maxWaitMs);
          timer.unref?.();
          waiting.push(entry);
        });
        onWaited?.(Math.round(now() - start), forced);
      }
      try {
        return await task();
      } finally {
        // Hand the slot straight to the next waiter, unless we ran past the
        // limit: then the slot is ours to give back.
        if (running > limit) running--;
        else {
          const next = waiting.shift();
          if (next) next.wake();
          else running--;
        }
      }
    },
    active: () => running,
    queued: () => waiting.length,
  };
}

export const CLAIM_BATCH_CONCURRENCY = msFromEnv("CLAIM_BATCH_CONCURRENCY", 4);
export const CLAIM_BATCH_MAX_WAIT_MS = msFromEnv(
  "CLAIM_BATCH_MAX_WAIT_MS",
  10_000,
);

export function claimGate(): ClaimGate {
  return processShared("claimGate", () =>
    createClaimGate(CLAIM_BATCH_CONCURRENCY, CLAIM_BATCH_MAX_WAIT_MS),
  );
}
