import { sql, type SQL } from "drizzle-orm";
import { createSharedCache } from "@/lib/sharedCache";
import { db } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import { badgesContractAddress } from "@/lib/onchain/badges";
import { hexesContractAddress } from "@/lib/onchain/hexes";

type Row<T> = T;

/**
 * Run at most `max` of the given tasks at once, in the order they were
 * asked for. The analytics build fires about 22 aggregates; all at once they
 * crowd out player traffic on the shared database, worst at boot when both
 * containers build together during a switchover (Reviewer on B023).
 */
export function limitConcurrency(max: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  const next = () => {
    active -= 1;
    waiting.shift()?.();
  };
  return function run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        active += 1;
        task().then(resolve, reject).finally(next);
      };
      if (active < max) start();
      else waiting.push(start);
    });
  };
}

/**
 * What the build needs of a database: the app's pool, or the settle loop's
 * own (scripts/challenges.ts), which writes the snapshot below.
 */
export type AnalyticsDb = { execute: (query: SQL) => PromiseLike<unknown> };

/** Aggregates of one build running against the database at the same time. */
export const ANALYTICS_QUERY_CONCURRENCY = 2;

/**
 * Public analytics dashboard endpoint. Powers `/stats` page and the MiniPay
 * listing evaluators (Stage 2 §8). Includes:
 *
 * - Lifetime counts (users, hexes, runs, distance).
 * - Active-user rolling windows: DAU (24h), WAU (7d), MAU (30d).
 * - Retention cohorts: D1, D7, D30 (percentage of players from a cohort day
 *   who returned N days later). Rolling over last 60 days of cohorts,
 *   averaged.
 * - On-chain: hexes minted, distinct capture txs, unique on-chain holders,
 *   plus contract addresses for Celoscan linkage.
 * - Country distribution (top 10 by hex count) for geography charts.
 */
export async function computeAnalytics(database: AnalyticsDb = db) {
  const run = limitConcurrency(ANALYTICS_QUERY_CONCURRENCY);
  const exec = (query: SQL) => run(() => Promise.resolve(database.execute(query)));
  const queries = await Promise.all([
    // Lifetime.
    exec(sql`SELECT COUNT(*)::int AS c FROM users`),
    exec(sql`SELECT COUNT(*)::int AS c FROM hexes`),
    exec(
      sql`SELECT COUNT(*)::int AS c FROM runs WHERE ended_at IS NOT NULL`,
    ),
    exec(
      sql`SELECT COALESCE(SUM(distance_meters), 0)::int AS c FROM runs`,
    ),
    // Activity windows (DAU, WAU, MAU).
    exec(
      sql`SELECT COUNT(DISTINCT user_address)::int AS c FROM runs WHERE started_at >= now() - interval '24 hours'`,
    ),
    exec(
      sql`SELECT COUNT(DISTINCT user_address)::int AS c FROM runs WHERE started_at >= now() - interval '7 days'`,
    ),
    exec(
      sql`SELECT COUNT(DISTINCT user_address)::int AS c FROM runs WHERE started_at >= now() - interval '30 days'`,
    ),
    // Runs volume windows.
    exec(
      sql`SELECT COUNT(*)::int AS c FROM runs WHERE ended_at >= now() - interval '24 hours'`,
    ),
    exec(
      sql`SELECT COUNT(*)::int AS c FROM runs WHERE ended_at >= now() - interval '7 days'`,
    ),
    // On-chain.
    exec(
      sql`SELECT COUNT(*)::int AS c FROM hexes WHERE minted_at IS NOT NULL`,
    ),
    exec(
      sql`SELECT COUNT(DISTINCT mint_tx_hash)::int AS c FROM hexes WHERE mint_tx_hash IS NOT NULL`,
    ),
    exec(
      sql`SELECT COUNT(DISTINCT owner_address)::int AS c FROM hexes WHERE minted_at IS NOT NULL`,
    ),
    // On-chain activity windows.
    exec(
      sql`SELECT COUNT(DISTINCT mint_tx_hash)::int AS c FROM hexes WHERE minted_at >= now() - interval '24 hours' AND mint_tx_hash IS NOT NULL`,
    ),
    exec(
      sql`SELECT COUNT(DISTINCT mint_tx_hash)::int AS c FROM hexes WHERE minted_at >= now() - interval '7 days' AND mint_tx_hash IS NOT NULL`,
    ),
    // Retention: D1/D7/D30 over the last 60 days of cohorts (D30: 90 to 30).
    // A "cohort day" = day of user's first run. Returned = ran at least one
    // more time exactly N days later (within 24h grace).
    //
    // The rate is returned players over new players summed across the
    // window, the same weighting as the chart (lib/stats/retentionPool.ts).
    // It used to be AVG of each day's rate, which let a 3-player day weigh as
    // much as a 300-player one and skipped days where nobody came back (the
    // LEFT JOIN left them null): D30 read 6% while the cohorts said under 2%.
    // A cohort only counts once its day N has fully passed.
    exec(sql`
      WITH first_runs AS (
        SELECT user_address, DATE_TRUNC('day', MIN(started_at)) AS cohort_day
        FROM runs
        GROUP BY user_address
      ),
      cohorts AS (
        SELECT cohort_day, COUNT(*)::float AS cohort_size
        FROM first_runs
        WHERE cohort_day >= NOW() - INTERVAL '60 days'
          AND cohort_day + INTERVAL '2 days' <= DATE_TRUNC('day', NOW())
        GROUP BY cohort_day
      ),
      d1 AS (
        SELECT fr.cohort_day, COUNT(DISTINCT fr.user_address)::float AS returned
        FROM first_runs fr
        WHERE EXISTS (
          SELECT 1 FROM runs r
          WHERE r.user_address = fr.user_address
            AND r.started_at >= fr.cohort_day + INTERVAL '1 day'
            AND r.started_at < fr.cohort_day + INTERVAL '2 days'
        )
        GROUP BY fr.cohort_day
      )
      SELECT COALESCE(
        SUM(COALESCE(d1.returned, 0)) / NULLIF(SUM(c.cohort_size), 0),
        0
      )::float AS c,
      COALESCE(SUM(c.cohort_size), 0)::int AS n
      FROM cohorts c
      LEFT JOIN d1 ON d1.cohort_day = c.cohort_day
    `),
    exec(sql`
      WITH first_runs AS (
        SELECT user_address, DATE_TRUNC('day', MIN(started_at)) AS cohort_day
        FROM runs
        GROUP BY user_address
      ),
      cohorts AS (
        SELECT cohort_day, COUNT(*)::float AS cohort_size
        FROM first_runs
        WHERE cohort_day >= NOW() - INTERVAL '60 days'
          AND cohort_day + INTERVAL '8 days' <= DATE_TRUNC('day', NOW())
        GROUP BY cohort_day
      ),
      d7 AS (
        SELECT fr.cohort_day, COUNT(DISTINCT fr.user_address)::float AS returned
        FROM first_runs fr
        WHERE EXISTS (
          SELECT 1 FROM runs r
          WHERE r.user_address = fr.user_address
            AND r.started_at >= fr.cohort_day + INTERVAL '7 days'
            AND r.started_at < fr.cohort_day + INTERVAL '8 days'
        )
        GROUP BY fr.cohort_day
      )
      SELECT COALESCE(
        SUM(COALESCE(d7.returned, 0)) / NULLIF(SUM(c.cohort_size), 0),
        0
      )::float AS c,
      COALESCE(SUM(c.cohort_size), 0)::int AS n
      FROM cohorts c
      LEFT JOIN d7 ON d7.cohort_day = c.cohort_day
    `),
    exec(sql`
      WITH first_runs AS (
        SELECT user_address, DATE_TRUNC('day', MIN(started_at)) AS cohort_day
        FROM runs
        GROUP BY user_address
      ),
      cohorts AS (
        SELECT cohort_day, COUNT(*)::float AS cohort_size
        FROM first_runs
        WHERE cohort_day >= NOW() - INTERVAL '90 days'
          AND cohort_day + INTERVAL '31 days' <= DATE_TRUNC('day', NOW())
        GROUP BY cohort_day
      ),
      d30 AS (
        SELECT fr.cohort_day, COUNT(DISTINCT fr.user_address)::float AS returned
        FROM first_runs fr
        WHERE EXISTS (
          SELECT 1 FROM runs r
          WHERE r.user_address = fr.user_address
            AND r.started_at >= fr.cohort_day + INTERVAL '30 days'
            AND r.started_at < fr.cohort_day + INTERVAL '31 days'
        )
        GROUP BY fr.cohort_day
      )
      SELECT COALESCE(
        SUM(COALESCE(d30.returned, 0)) / NULLIF(SUM(c.cohort_size), 0),
        0
      )::float AS c,
      COALESCE(SUM(c.cohort_size), 0)::int AS n
      FROM cohorts c
      LEFT JOIN d30 ON d30.cohort_day = c.cohort_day
    `),
    // Top countries by hex count (for geography chart).
    exec(sql`
      SELECT country, COUNT(*)::int AS count
      FROM hexes
      WHERE country IS NOT NULL
      GROUP BY country
      ORDER BY count DESC
    `),
    // Runs by how they were done. Stored move_mode, else the same speed
    // buckets as lib/runs/moveMode.ts. Only runs that captured something.
    exec(sql`
      WITH r AS (
        SELECT
          hexes_claimed,
          distance_meters,
          EXTRACT(EPOCH FROM (ended_at - started_at)) AS secs,
          move_mode
        FROM runs
        WHERE ended_at IS NOT NULL AND hexes_claimed > 0
      )
      SELECT
        COALESCE(move_mode, CASE
          WHEN distance_meters < 30 OR secs < 20 THEN 'none'
          WHEN distance_meters / secs * 3.6 >= 300 THEN 'plane'
          WHEN distance_meters / secs * 3.6 >= 130 THEN 'train'
          WHEN distance_meters / secs * 3.6 >= 40 THEN 'car'
          WHEN distance_meters / secs * 3.6 >= 15 THEN 'bike'
          ELSE 'foot'
        END) AS mode,
        COUNT(*)::int AS runs,
        COALESCE(SUM(hexes_claimed), 0)::int AS blocks,
        COALESCE(SUM(distance_meters), 0)::bigint::float AS meters
      FROM r
      GROUP BY 1
    `),
    // Typical run (moved at least 30 m and captured something) and records.
    exec(sql`
      SELECT
        COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (ended_at - started_at))), 0)::float AS median_secs,
        COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY distance_meters), 0)::float AS median_meters,
        COALESCE(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY hexes_claimed), 0)::float AS median_blocks,
        COALESCE(MAX(hexes_claimed), 0)::int AS best_blocks,
        COALESCE(MAX(distance_meters), 0)::int AS best_meters
      FROM runs
      WHERE ended_at IS NOT NULL AND hexes_claimed > 0 AND distance_meters >= 30
    `),
    // Runs per day, last 14 days (UTC).
    exec(sql`
      SELECT TO_CHAR(g.d, 'YYYY-MM-DD') AS "day", COALESCE(x.n, 0)::int AS runs
      FROM generate_series(
        DATE_TRUNC('day', NOW()) - INTERVAL '13 days',
        DATE_TRUNC('day', NOW()),
        INTERVAL '1 day'
      ) AS g(d)
      LEFT JOIN (
        SELECT DATE_TRUNC('day', ended_at) AS dd, COUNT(*) AS n
        FROM runs
        WHERE ended_at >= DATE_TRUNC('day', NOW()) - INTERVAL '13 days'
          AND hexes_claimed > 0
        GROUP BY 1
      ) x ON x.dd = g.d
      ORDER BY g.d
    `),
    // Blocks taken from another player, all time.
    exec(sql`SELECT COALESCE(SUM(conquests), 0)::int AS c FROM users`),
    // Cities within top countries.
    exec(sql`
      SELECT country, city, COUNT(*)::int AS count
      FROM hexes
      WHERE country IS NOT NULL AND city IS NOT NULL
      GROUP BY country, city
      ORDER BY country, count DESC
    `),
  ]);

  const [
    users,
    hexes,
    runsLifetime,
    distance,
    dau,
    wau,
    mau,
    runs24h,
    runs7d,
    hexesOnchain,
    captureTxs,
    onchainHolders,
    onchainTxs24h,
    onchainTxs7d,
    retentionD1,
    retentionD7,
    retentionD30,
    topCountriesRows,
    runsByModeRows,
    runShapeRows,
    runsPerDayRows,
    conquestsTotal,
    topCitiesRows,
  ] = queries;

  const shape = (runShapeRows as unknown as Array<{
    median_secs: number;
    median_meters: number;
    median_blocks: number;
    best_blocks: number;
    best_meters: number;
  }>)[0];

  const scalar = (q: unknown) =>
    (q as unknown as Row<Array<{ c: number }>>)[0]?.c ?? 0;
  const cohortSize = (q: unknown) =>
    (q as unknown as Row<Array<{ n: number }>>)[0]?.n ?? 0;

  return {
    totalPlayers: scalar(users),
    totalBlocks: scalar(hexes),
    runsLifetime: scalar(runsLifetime),
    totalDistanceMeters: scalar(distance),
    // Activity (unique users in window).
    dau: scalar(dau),
    wau: scalar(wau),
    mau: scalar(mau),
    // Also keep the legacy alias so /stats page doesn't break.
    activePlayers7d: scalar(wau),
    // Runs volume windows.
    runs24h: scalar(runs24h),
    runs7d: scalar(runs7d),
    // Retention (0..1 float, rolling 60-day cohort average).
    retention: {
      d1: scalar(retentionD1),
      d7: scalar(retentionD7),
      d30: scalar(retentionD30),
    },
    // Players in the cohorts behind each rate. The page hides a rate whose
    // cohorts are too small to mean anything yet.
    retentionCohort: {
      d1: cohortSize(retentionD1),
      d7: cohortSize(retentionD7),
      d30: cohortSize(retentionD30),
    },
    // On-chain.
    hexesOnchain: scalar(hexesOnchain),
    captureTxs: scalar(captureTxs),
    onchainHolders: scalar(onchainHolders),
    onchainTxs24h: scalar(onchainTxs24h),
    onchainTxs7d: scalar(onchainTxs7d),
    hexesContract: hexesContractAddress(),
    badgesContract: badgesContractAddress(),
    // Country distribution with nested cities.
    topCountries: topCountriesRows as unknown as Array<{
      country: string;
      count: number;
    }>,
    citiesByCountry: topCitiesRows as unknown as Array<{
      country: string;
      city: string;
      count: number;
    }>,
    // Runs breakdown.
    runsByMode: (runsByModeRows as unknown as Array<{
      mode: string;
      runs: number;
      blocks: number;
      meters: number;
    }>).filter((r) => r.mode !== "none"),
    typicalRun: {
      seconds: Math.round(shape?.median_secs ?? 0),
      meters: Math.round(shape?.median_meters ?? 0),
      blocks: Math.round(shape?.median_blocks ?? 0),
    },
    records: {
      blocks: shape?.best_blocks ?? 0,
      meters: shape?.best_meters ?? 0,
    },
    runsPerDay: runsPerDayRows as unknown as Array<{ day: string; runs: number }>,
    conquests: scalar(conquestsTotal),
    chain: "celo",
    chainId: 42220,
  };
}

export type Analytics = Awaited<ReturnType<typeof computeAnalytics>> & {
  /** When this copy was built (ISO). /stats can say how old it is. */
  computedAt: string;
};

/**
 * Twenty-two aggregates over `hexes` and `runs`, several of them full scans
 * of a table that now holds ~929k rows. With a plain 60 s TTL and real
 * traffic of about one call every 25 minutes, almost every visitor paid the
 * whole build: p50 4.7 s, p95 10.4 s in 48 h of access log (B023).
 *
 * Then one shared copy for 15 minutes, served stale while a new one builds,
 * and built once at boot. Analytics (2026-12-22): live counters can lag up
 * to 5 min, totals and 7/30-day windows up to 15 min (they move well under
 * 1% in that time), retention and runs per day up to 6 h. `computedAt` says
 * how old the copy is.
 *
 * Since 2027-01-01 the app no longer builds it at all while the snapshot
 * row exists: the settle loop builds it every 15 minutes in its own process
 * and pool and writes it to stats_snapshot (writeAnalyticsSnapshot). Each
 * container had been building it itself, 6 s of database time per build
 * under load (COUNT DISTINCT over runs the biggest part), and the build's
 * event loop time landed on player requests. The app reads the row (one
 * primary key lookup, kept a minute) and builds live only when the row is
 * missing: before the first pass after a deploy, or if the loop never wrote
 * one. The live copy keeps its 15 minute cache.
 *
 * The caches are held on globalThis: the server bundle loads this module
 * once for instrumentation.ts (the boot warm) and once for the route, and
 * only globalThis is shared between the two (same reason as
 * lib/map/worldList).
 */
const ANALYTICS_TTL_MS = 15 * 60_000;
/** How long the app keeps the row it read before it reads it again. */
const SNAPSHOT_READ_TTL_MS = 60_000;
const SHARED_KEY = Symbol.for("miniklaim.statsAnalytics");
type AnalyticsCaches = {
  row: ReturnType<typeof createSharedCache<Analytics>>;
  live: ReturnType<typeof createSharedCache<Analytics>>;
};
const holder = globalThis as unknown as Record<symbol, AnalyticsCaches | undefined>;
const caches = (holder[SHARED_KEY] ??= {
  row: createSharedCache<Analytics>(SNAPSHOT_READ_TTL_MS, { serveStaleWhileRevalidating: true }),
  live: createSharedCache<Analytics>(ANALYTICS_TTL_MS, { serveStaleWhileRevalidating: true }),
});

/** The stats_snapshot row the settle loop writes. */
export const ANALYTICS_SNAPSHOT_KEY = "analytics";
/** The settle loop rebuilds the row once it is this old (the old TTL). */
export const ANALYTICS_SNAPSHOT_MAX_AGE_MS = ANALYTICS_TTL_MS;

async function buildLive(): Promise<Analytics> {
  const value = await computeAnalytics();
  return { ...value, computedAt: new Date().toISOString() };
}

/**
 * The snapshot row as the route serves it, or null when there is none. The
 * contract addresses come from this process's env, not from the row.
 */
export async function readAnalyticsSnapshot(database: AnalyticsDb = db): Promise<Analytics | null> {
  const rows = (await database.execute(sql`
    SELECT payload, built_at AS "builtAt"
    FROM stats_snapshot
    WHERE key = ${ANALYTICS_SNAPSHOT_KEY}
  `)) as unknown as Array<{ payload: Analytics; builtAt: Date | string }>;
  const r = rows[0];
  if (!r) return null;
  return {
    ...r.payload,
    hexesContract: hexesContractAddress(),
    badgesContract: badgesContractAddress(),
    computedAt: new Date(r.builtAt).toISOString(),
  };
}

/**
 * Build the analytics and write the snapshot row, when it is missing or at
 * least ANALYTICS_SNAPSHOT_MAX_AGE_MS old. For the settle loop, with its own
 * pool. Returns whether it built.
 */
export async function writeAnalyticsSnapshot(
  database: AnalyticsDb,
  maxAgeMs = ANALYTICS_SNAPSHOT_MAX_AGE_MS,
): Promise<boolean> {
  const ages = (await database.execute(sql`
    SELECT (EXTRACT(EPOCH FROM now() - built_at) * 1000)::float8 AS "ageMs"
    FROM stats_snapshot
    WHERE key = ${ANALYTICS_SNAPSHOT_KEY}
  `)) as unknown as Array<{ ageMs: number }>;
  if (ages[0] && ages[0].ageMs < maxAgeMs) return false;
  const value = await computeAnalytics(database);
  await database.execute(sql`
    INSERT INTO stats_snapshot (key, payload, built_at)
    VALUES (${ANALYTICS_SNAPSHOT_KEY}, ${JSON.stringify(value)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, built_at = EXCLUDED.built_at
  `);
  return true;
}

/**
 * A row this old means the settle loop stopped writing it (container down,
 * every pass failing): treat it as missing and build live, as the app did
 * before, instead of serving a frozen copy (Reviewer on 904). Three missed
 * rebuilds.
 */
export const ANALYTICS_SNAPSHOT_STALE_MS = 3 * ANALYTICS_SNAPSHOT_MAX_AGE_MS;

/** Whether the "row too old" warning went out since the last fresh row. */
let warnedStale = false;

async function build(): Promise<Analytics> {
  // A failed read (the table not there yet during a deploy) is a missing row.
  const row = await readAnalyticsSnapshot().catch(() => null);
  if (row) {
    const ageMs = Date.now() - Date.parse(row.computedAt);
    if (ageMs <= ANALYTICS_SNAPSHOT_STALE_MS) {
      warnedStale = false;
      return row;
    }
    if (!warnedStale) {
      warnedStale = true;
      log.warn("analytics snapshot too old, building live", { ageMs: Math.round(ageMs) });
    }
  }
  return caches.live.get("all", buildLive);
}

export function getAnalytics(): Promise<Analytics> {
  return caches.row.get("all", build);
}

const log = createLogger("stats:analytics");

/**
 * Wait before the boot warm: 10 min after ready plus up to 1 min of jitter.
 * It was 2 min, which put its 22 aggregates on the app's pool right as a new
 * container took its first traffic (23.8 s on 12-24, with GC stalls and the
 * player calls of that minute all slow). Ten minutes is after the
 * switchover and the first wave (Engineering Lead 2026-12-25). A /stats
 * call before it builds the copy itself and waits for it, as it always did:
 * the public stats endpoint answers late rather than with an error.
 */
export const WARM_DELAY_MS = 10 * 60_000;
export const WARM_JITTER_MS = 60_000;

/**
 * Build the first copy shortly after boot, so the first visitor after a
 * deploy does not wait. A visitor who comes before it builds the copy
 * themselves, which the warm then reuses.
 */
export async function warmAnalytics(
  opts: { delayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const delayMs =
    opts.delayMs ?? WARM_DELAY_MS + Math.floor(Math.random() * WARM_JITTER_MS);
  const sleep =
    opts.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        // Never keep the process alive just for the warm.
        (t as { unref?: () => void }).unref?.();
      }));
  if (delayMs > 0) await sleep(delayMs);
  const started = Date.now();
  log.warn("analytics warm started");
  try {
    await getAnalytics();
    log.warn("analytics warm done", { ms: Date.now() - started });
  } catch (e) {
    log.warn("analytics warm incomplete", {
      ms: Date.now() - started,
      message: e instanceof Error ? e.message : String(e),
    });
  }
}
