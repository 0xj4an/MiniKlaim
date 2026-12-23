import { track } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import { ownedQueues, sweepQueues } from "@/lib/runs/queueSweep";
import { runToken } from "@/lib/wallet/runTokens";

const log = createLogger("client:queueSweep");

/** Retries after a sweep that could not finish (offline, 429, 5xx). */
const RETRY_MS = 60_000;
const MAX_RETRIES = 3;

let timer: number | null = null;
let running = false;
let retries = 0;

async function runOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const result = await sweepQueues({
      storage: window.localStorage,
      token: runToken,
      skip: ownedQueues(),
      // A wrapper, not window.fetch itself, which must not be called as a
      // method of another object (QA on #529).
      fetchImpl: (input, init) => fetch(input, init),
      now: Date.now,
      onDropped: (runId, reason, count, info) => {
        log.warn("queue dropped", { runId, reason, count, ...info });
        track("run_queue_dropped", {
          reason,
          count,
          runAgeMin: info.ageMin,
          runId,
          source: "sweep",
          serverClosed: info.serverClosed,
          lateReason: info.lateReason,
        });
      },
      onAccepted: (runId, count) => {
        log.info("late queue accepted", { runId, count });
        track("run_queue_late_accepted", { count });
      },
    });
    if (result.retryLater && retries < MAX_RETRIES) {
      retries += 1;
      scheduleQueueSweep(RETRY_MS);
    } else if (!result.retryLater) {
      retries = 0;
    }
  } catch (e) {
    // No storage (private mode) or a bug: nothing is lost, the queues stay.
    log.warn("queue sweep failed", {
      message: e instanceof Error ? e.message : String(e),
    });
  } finally {
    running = false;
  }
}

/**
 * Send the blocks stored for runs no screen is sending (finished with a bad
 * network, closed by the server, app killed). Called on app start and after
 * a finish that left blocks behind. One sweep at a time.
 */
export function scheduleQueueSweep(delayMs = 5_000): void {
  if (typeof window === "undefined") return;
  if (timer !== null) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = null;
    void runOnce();
  }, delayMs);
}
