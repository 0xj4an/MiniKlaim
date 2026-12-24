import { createLogger } from "@/lib/logger";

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
};

type Sample = { pool: number; direct: number; failed?: boolean };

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
  };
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

let started = false;

/** Start probing. Safe to call twice; the timers never keep the process up. */
export async function startLoadProbe(): Promise<void> {
  if (started || process.env.LOAD_PROBE === "off" || !process.env.DATABASE_URL)
    return;
  started = true;
  const [{ monitorEventLoopDelay }, { default: postgres }, { pg }] =
    await Promise.all([
      import("node:perf_hooks"),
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

  const probe = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      const poolQuery = pg`select 1`.execute();
      const pool = await timed(poolQuery);
      const ownQuery = own`select 1`.execute();
      const direct = await timed(ownQuery);
      samples.push({
        pool: pool.ms,
        direct: direct.ms,
        failed: pool.failed || direct.failed,
      });
      // A capped query is still queued: no new probe until it settles, so a
      // starved pool does not collect one more select every 10 s.
      await Promise.allSettled([poolQuery, ownQuery]);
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
    samples = [];
    delay.reset();
    log.warn("load minute", line);
  }, REPORT_EVERY_MS);
  report.unref();
}
