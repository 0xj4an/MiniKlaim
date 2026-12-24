/**
 * Per-part durations of a route, summed into one log line per window
 * (like the block-image counts of B106c): for each part, how many calls,
 * and the p50, p95 and max in ms since the last line. Durations only, no
 * wallet, id or route parameter.
 *
 * The first sample writes at once; later ones are summed into one line at
 * the end of the window, so a burst of 300 calls writes one line, not 300.
 */
export type PartSummary = { n: number; p50: number; p95: number; max: number };

export type PartTimings = {
  /** Record one call's duration for a part. */
  record: (part: string, ms: number) => void;
  /** Time a promise as a part, whatever it settles to. */
  time: <T>(part: string, work: Promise<T>) => Promise<T>;
  /** Write the pending line now (tests). */
  flush: () => void;
};

export function summarize(samples: readonly number[]): PartSummary {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0;
  return {
    n: sorted.length,
    p50: at(0.5),
    p95: at(0.95),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

/** Kept per part between two lines; a window past this is cut, not grown. */
const MAX_SAMPLES_PER_PART = 5_000;

export function createPartTimings(
  write: (parts: Record<string, PartSummary>) => void,
  everyMs = 60_000,
  now: () => number = Date.now,
): PartTimings {
  let samples = new Map<string, number[]>();
  let loggedAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (samples.size === 0) return;
    const parts: Record<string, PartSummary> = {};
    for (const [part, list] of samples) parts[part] = summarize(list);
    samples = new Map();
    loggedAt = now();
    try {
      write(parts);
    } catch {
      // A failed log line never fails the request that triggered it.
    }
  }

  function record(part: string, ms: number) {
    const list = samples.get(part) ?? [];
    if (list.length < MAX_SAMPLES_PER_PART) list.push(Math.round(ms));
    samples.set(part, list);
    const wait = loggedAt + everyMs - now();
    if (loggedAt === 0 || wait <= 0) {
      flush();
    } else if (!timer) {
      timer = setTimeout(flush, wait);
      // Never keeps a process alive on its own.
      timer.unref?.();
    }
  }

  return {
    record,
    time(part, work) {
      const t0 = now();
      return work.finally(() => record(part, now() - t0));
    },
    flush,
  };
}
