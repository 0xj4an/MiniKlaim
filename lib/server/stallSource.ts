import { processShared } from "@/lib/processShared";

/**
 * Which known piece of work was running when the event loop stalled.
 *
 * The load line (lib/loadProbe) says a minute had a 3 s stall, not what held
 * the process. Slow claims on 12-25 all landed on stalls, and the suspects
 * were the world list read, the analytics warm and the garbage collector;
 * telling them apart took log archaeology. Heavy work now names itself with
 * `busySection`, and a stall watcher logs, for each stall, the sections that
 * overlapped it and the GC time inside it. A stall with no section and no GC
 * is something not yet named (a route handler, JSON of a big answer).
 *
 * Counts and names only: nothing about players.
 */
export type Section = { name: string; start: number; end: number | null };

type Shared = {
  open: Set<Section>;
  /** Sections that ended lately, newest last. */
  done: Section[];
  /** GC pauses lately: [start, end] in performance.now() ms. */
  gc: Array<[number, number]>;
};

const KEEP = 64;

const shared = processShared<Shared>("stallSource", () => ({
  open: new Set(),
  done: [],
  gc: [],
}));

function push<T>(list: T[], item: T): void {
  list.push(item);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
}

/** Run `work` as a named section. Async work counts until it settles. */
export async function busySection<T>(
  name: string,
  work: () => Promise<T> | T,
  now: () => number = () => performance.now(),
): Promise<T> {
  const section: Section = { name, start: now(), end: null };
  shared.open.add(section);
  try {
    return await work();
  } finally {
    section.end = now();
    shared.open.delete(section);
    push(shared.done, section);
  }
}

/** Record a GC pause seen by a PerformanceObserver. */
export function noteGc(start: number, ms: number): void {
  push(shared.gc, [start, start + ms]);
}

export type StallBlame = {
  /** Section names that overlapped the stall, each once, in start order. */
  during: string[];
  /** GC pause time inside the stall. */
  gcMs: number;
};

/** What overlapped [from, to]. Exported for tests. */
export function blame(from: number, to: number): StallBlame {
  const hits: Section[] = [];
  const overlaps = (s: Section) => s.start <= to && (s.end === null || s.end >= from);
  for (const s of shared.done) if (overlaps(s)) hits.push(s);
  for (const s of shared.open) if (overlaps(s)) hits.push(s);
  hits.sort((a, b) => a.start - b.start);
  const during = [...new Set(hits.map((s) => s.name))];
  let gcMs = 0;
  for (const [s, e] of shared.gc) {
    const lo = Math.max(s, from);
    const hi = Math.min(e, to);
    if (hi > lo) gcMs += hi - lo;
  }
  return { during, gcMs: Math.round(gcMs) };
}

/** Forget everything. Tests only. */
export function resetStallSource(): void {
  shared.open.clear();
  shared.done.length = 0;
  shared.gc.length = 0;
}

const TICK_MS = 100;
/** A tick this much later than due is logged as a stall. */
export const STALL_MS = 500;
/** At most this many stall lines a minute; the rest are only counted. */
const MAX_LINES_PER_MINUTE = 20;

let watching = false;

/**
 * Start the stall watcher. `log` gets one line per stall over STALL_MS:
 * `{ ms, during, gcMs }`, plus `{ dropped }` for a minute that had more
 * stalls than lines. Safe to call twice; the timer never keeps the
 * process up.
 */
export function watchStalls(log: (fields: Record<string, unknown>) => void): void {
  if (watching) return;
  watching = true;
  let last = performance.now();
  let lines = 0;
  let dropped = 0;
  let minute = Math.floor(Date.now() / 60_000);
  const tick = setInterval(() => {
    const t = performance.now();
    const late = t - last - TICK_MS;
    const from = last;
    last = t;
    const m = Math.floor(Date.now() / 60_000);
    if (m !== minute) {
      if (dropped > 0) log({ dropped });
      minute = m;
      lines = 0;
      dropped = 0;
    }
    if (late < STALL_MS) return;
    if (lines >= MAX_LINES_PER_MINUTE) {
      dropped += 1;
      return;
    }
    lines += 1;
    log({ ms: Math.round(late), ...blame(from, t) });
  }, TICK_MS);
  tick.unref();
}
