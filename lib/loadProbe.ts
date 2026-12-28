import { createLogger } from "@/lib/logger";
import { noteGc, watchStalls } from "@/lib/server/stallSource";

/**
 * One line a minute that says where request time goes when the app is slow.
 *
 * 24 Dec 2026: 113 players had slow calls on many routes at once, and Caddy
 * timed users/stats at about 3 s while Postgres had no slow query. Two
 * shared causes fit that: requests waiting for one of the pool's 10
 * connections, or a process that cannot run because the host is short of
 * CPU. This measures both with the same probe, so a slow minute can be
 * blamed on one of them:
 *
 * - `poolMs`: `select 1` through the app's own pool, so it waits behind
 *   whatever the requests are running.
 * - `directMs`: the same query on a connection of its own, so it waits for
 *   nothing but Postgres and the network.
 * - `loopP99Ms` / `loopMaxMs`: how late this process ran its timers.
 *
 * - `lockWaitersMax` / `lockWaitMaxMs` / `lockProbes`: backends of this
 *   database waiting on a lock (pg_stat_activity, wait_event_type 'Lock'),
 *   read on the probe's own connection: the most at once, the longest
 *   running query among them, and how many probes saw any. If retried claim
 *   batches fight over the same blocks' row locks (applyStrengthBatch's
 *   FOR UPDATE), it shows here; read-only, counts and durations only.
 *
 * - `heapUsedMb` / `rssMb`: memory at the end of the minute, and `gcMs` /
 *   `gcCount` / `gcMaxMs`: garbage collection pauses in it (perf_hooks
 *   "gc" entries). The primary logged 1.6 s of GC in one minute after the
 *   12-24 deploy; this shows whether the in-process caches push memory up.
 *
 * Pool wait is poolMs minus directMs. A slow minute with a high pool wait
 * and a quiet loop points at the pool. A late loop with no pool wait points
 * at the host.
 *
 * Logged at warn so it gets past the production log floor. LOAD_PROBE=off
 * turns it off.
 */
const PROBE_EVERY_MS = 10_000;
const REPORT_EVERY_MS = 60_000;
/** A probe that has not answered by then counts as this long. */
const PROBE_TIMEOUT_MS = 9_000;

export type ProbeMinute = {
  probes: number;
  poolP50Ms: number;
  poolMaxMs: number;
  directP50Ms: number;
  directMaxMs: number;
  waitMaxMs: number;
  /** Probes whose query failed; their time is not a real round trip. */
  failed: number;
  loopP99Ms: number;
  loopMaxMs: number;
  lockWaitersMax: number;
  lockWaitMaxMs: number;
  lockProbes: number;
};

type Sample = {
  pool: number;
  direct: number;
  failed?: boolean;
  /** Backends waiting on a lock, and the longest running query among them. */
  lock?: { waiters: number; maxMs: number };
};

function pct(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(
    sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))],
  );
}

/** The minute's line from its probes and the loop delay (in ns, as node gives it). */
export function summarizeMinute(
  samples: Sample[],
  loopNs: { p99: number; max: number },
): ProbeMinute {
  const ms = (v: number) => (Number.isFinite(v) ? Math.round(v / 1e6) : 0);
  const good = samples.filter((s) => !s.failed);
  const pool = good.map((s) => s.pool);
  const direct = good.map((s) => s.direct);
  return {
    probes: samples.length,
    poolP50Ms: pct(pool, 0.5),
    poolMaxMs: pct(pool, 1),
    directP50Ms: pct(direct, 0.5),
    directMaxMs: pct(direct, 1),
    waitMaxMs: Math.max(0, ...good.map((s) => Math.round(s.pool - s.direct))),
    failed: samples.length - good.length,
    loopP99Ms: ms(loopNs.p99),
    loopMaxMs: ms(loopNs.max),
    lockWaitersMax: Math.max(0, ...samples.map((s) => s.lock?.waiters ?? 0)),
    lockWaitMaxMs: Math.max(0, ...samples.map((s) => Math.round(s.lock?.maxMs ?? 0))),
    lockProbes: samples.filter((s) => (s.lock?.waiters ?? 0) > 0).length,
  };
}

export type MemoryMinute = {
  heapUsedMb: number;
  rssMb: number;
  gcMs: number;
  gcCount: number;
  gcMaxMs: number;
  /**
   * Scavenges (young generation, kind 1) and mark-compacts (kind 4) by time,
   * and how many mark-compacts. Incremental marking and weak callbacks
   * count in gcMs only.
   */
  gcMinorMs: number;
  gcMajorMs: number;
  gcMajorCount: number;
  /** Used MB per V8 heap space: young, old, and large objects. */
  newSpaceMb: number;
  oldSpaceMb: number;
  largeSpaceMb: number;
  /** Blocks held by the world map's in-memory state (lib/map/worldState). */
  worldBlocks: number;
};

/** One GC pause: its length and its perf_hooks kind (detail.kind). */
export type GcPause = { ms: number; kind: number };

/** perf_hooks gc entry kinds: NODE_PERFORMANCE_GC_MINOR and _MAJOR. */
export const GC_KIND_MINOR = 1;
export const GC_KIND_MAJOR = 4;

/**
 * The minute's memory fields from its GC pauses, process.memoryUsage(),
 * v8.getHeapSpaceStatistics() and the world state's block count.
 */
export function summarizeMemory(
  pauses: readonly GcPause[],
  mem: { heapUsed: number; rss: number },
  spaces: ReadonlyArray<{ space_name: string; space_used_size: number }> = [],
  worldBlocks = 0,
): MemoryMinute {
  const mb = (v: number) => Math.round(v / (1024 * 1024));
  const sum = (list: readonly GcPause[]) => Math.round(list.reduce((a, p) => a + p.ms, 0));
  const used = (name: string) => mb(spaces.find((sp) => sp.space_name === name)?.space_used_size ?? 0);
  const major = pauses.filter((p) => p.kind === GC_KIND_MAJOR);
  return {
    heapUsedMb: mb(mem.heapUsed),
    rssMb: mb(mem.rss),
    gcMs: sum(pauses),
    gcCount: pauses.length,
    gcMaxMs: Math.round(Math.max(0, ...pauses.map((p) => p.ms))),
    gcMinorMs: sum(pauses.filter((p) => p.kind === GC_KIND_MINOR)),
    gcMajorMs: sum(major),
    gcMajorCount: major.length,
    newSpaceMb: used("new_space"),
    oldSpaceMb: used("old_space"),
    largeSpaceMb: used("large_object_space"),
    worldBlocks,
  };
}

/** The world map state's block count, read from where lib/map/worldList keeps it. */
function worldBlocksNow(): number {
  const shared = (globalThis as unknown as Record<symbol, { live?: { state?: { size?: number } } | null } | undefined>)[
    Symbol.for("miniklaim.worldList")
  ];
  return shared?.live?.state?.size ?? 0;
}

/**
 * How long `work` took, capped at PROBE_TIMEOUT_MS, and whether it failed.
 * Never throws. A capped query keeps running: `work` is the caller's, so it
 * can wait for it to settle before probing again.
 */
export async function timed(
  work: Promise<unknown>,
  now = () => performance.now(),
): Promise<{ ms: number; failed: boolean }> {
  const t0 = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<"capped">((resolve) => {
    timer = setTimeout(() => resolve("capped"), PROBE_TIMEOUT_MS);
  });
  try {
    const out = await Promise.race([
      work.then(
        () => "ok" as const,
        () => "failed" as const,
      ),
      cap,
    ]);
    return { ms: now() - t0, failed: out === "failed" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Backends of this database waiting on a lock right now, and the longest
 * running query among them (ms since its start: the wait itself is not
 * timed by Postgres, so this is an upper bound).
 */
async function lockWaits(
  own: (strings: TemplateStringsArray) => PromiseLike<Array<Record<string, unknown>>>,
): Promise<{ waiters: number; maxMs: number }> {
  const [row] = await own`
    select count(*)::int as waiters,
      coalesce(max(extract(epoch from now() - query_start) * 1000), 0)::int as max_ms
    from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`;
  return { waiters: Number(row?.waiters ?? 0), maxMs: Number(row?.max_ms ?? 0) };
}

let started = false;

/** Start probing. Safe to call twice; the timers never keep the process up. */
export async function startLoadProbe(): Promise<void> {
  if (started || process.env.LOAD_PROBE === "off" || !process.env.DATABASE_URL)
    return;
  started = true;
  const [{ monitorEventLoopDelay, PerformanceObserver }, { getHeapSpaceStatistics }, { default: postgres }, { pg }] =
    await Promise.all([
      import("node:perf_hooks"),
      import("node:v8"),
      import("postgres"),
      import("@/lib/db"),
    ]);
  const log = createLogger("server:load");
  const own = postgres(process.env.DATABASE_URL, {
    prepare: false,
    max: 1,
    idle_timeout: 0,
  });
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let samples: Sample[] = [];
  let busy = false;
  // GC pauses of the current minute. Capped so a GC storm cannot grow it.
  let gcPauses: GcPause[] = [];
  const gc = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (gcPauses.length >= 10_000) break;
      const kind = (entry as unknown as { detail?: { kind?: number } | null }).detail?.kind;
      gcPauses.push({ ms: entry.duration, kind: kind ?? 0 });
      noteGc(entry.startTime, entry.duration);
    }
  });
  try {
    gc.observe({ entryTypes: ["gc"] });
  } catch {
    // No gc entries on this runtime: the fields stay at zero.
  }

  // Each stall over half a second, with the named work and GC inside it.
  watchStalls((fields) => log.warn("loop stall", fields));

  const probe = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      const poolQuery = pg`select 1`.execute();
      const pool = await timed(poolQuery);
      const ownQuery = own`select 1`.execute();
      const direct = await timed(ownQuery);
      const sample: Sample = {
        pool: pool.ms,
        direct: direct.ms,
        failed: pool.failed || direct.failed,
      };
      samples.push(sample);
      // A capped query is still queued: no new probe until it settles, so a
      // starved pool does not collect one more select every 10 s.
      await Promise.allSettled([poolQuery, ownQuery]);
      // Then the lock count, on the probe's own connection, now free.
      sample.lock = await lockWaits(own).catch(() => undefined);
    })().finally(() => {
      busy = false;
    });
  }, PROBE_EVERY_MS);
  probe.unref();

  const report = setInterval(() => {
    const line = summarizeMinute(samples, {
      p99: delay.percentile(99),
      max: delay.max,
    });
    const memory = summarizeMemory(
      gcPauses,
      process.memoryUsage(),
      getHeapSpaceStatistics(),
      worldBlocksNow(),
    );
    samples = [];
    gcPauses = [];
    delay.reset();
    log.warn("load minute", { ...line, ...memory });
  }, REPORT_EVERY_MS);
  report.unref();
}
