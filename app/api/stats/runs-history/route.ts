import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { createSharedCache } from "@/lib/sharedCache";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export type RunsDay = {
  day: string;
  runs: number;
  blocks: number;
  km: number;
  /** Typical route that day (medians); null on a day with no routes. */
  minutes: number | null;
  typicalKm: number | null;
  typicalBlocks: number | null;
};

/**
 * Routes per UTC day for the charts on `/stats`, by the day they ended.
 * Counts use the same routes as "Routes per day" there (finished, at least
 * one block); the typical route uses the same ones as the "Typical route"
 * cards (also at least 30 m), as medians.
 */
async function computeHistory(): Promise<RunsDay[]> {
  const rows = await db.execute(sql`
    WITH r AS (
      SELECT
        (ended_at AT TIME ZONE 'UTC')::date AS d,
        hexes_claimed,
        distance_meters,
        EXTRACT(EPOCH FROM (ended_at - started_at)) AS secs
      FROM runs
      WHERE ended_at IS NOT NULL AND hexes_claimed > 0
    ),
    per AS (
      SELECT
        d,
        COUNT(*)::int AS runs,
        SUM(hexes_claimed)::int AS blocks,
        SUM(distance_meters)::float AS meters,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY secs) FILTER (WHERE distance_meters >= 30) AS med_secs,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY distance_meters) FILTER (WHERE distance_meters >= 30) AS med_meters,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY hexes_claimed) FILTER (WHERE distance_meters >= 30) AS med_blocks
      FROM r
      GROUP BY d
    ),
    days AS (
      SELECT gs::date AS day
      FROM generate_series(
        (SELECT MIN(d) FROM r),
        (NOW() AT TIME ZONE 'UTC')::date,
        INTERVAL '1 day'
      ) AS gs
    )
    SELECT
      TO_CHAR(days.day, 'YYYY-MM-DD') AS "day",
      COALESCE(per.runs, 0)::int AS runs,
      COALESCE(per.blocks, 0)::int AS blocks,
      ROUND((COALESCE(per.meters, 0) / 1000)::numeric, 1)::float AS km,
      ROUND((per.med_secs / 60)::numeric, 1)::float AS minutes,
      ROUND((per.med_meters / 1000)::numeric, 2)::float AS "typicalKm",
      ROUND(per.med_blocks::numeric, 1)::float AS "typicalBlocks"
    FROM days
    LEFT JOIN per ON per.d = days.day
    ORDER BY days.day
  `);
  return rows as unknown as RunsDay[];
}

const HISTORY_TTL_MS = 10 * 60_000;
const historyCache = createSharedCache<RunsDay[]>(HISTORY_TTL_MS, {
  serveStaleWhileRevalidating: true,
});

export async function GET() {
  const days = await historyCache.get("all", computeHistory);
  return NextResponse.json(
    { days },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
