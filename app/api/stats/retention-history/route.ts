import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { createSharedCache } from "@/lib/sharedCache";
import { db } from "@/lib/db";
import { poolRetention, type CohortDay, type RetentionPoint } from "@/lib/stats/retentionPool";

export const dynamic = "force-dynamic";

/**
 * D1, D7 and D30 retention per cohort day for the chart on `/stats`. Same
 * definition as the cards there: a cohort is the UTC day of a wallet's first
 * run, and it returned on day N if it started a run on cohort day + N. Each
 * point pools seven cohort days (lib/stats/retentionPool.ts).
 */
async function computeHistory(): Promise<RetentionPoint[]> {
  const rows = await db.execute(sql`
    WITH fr AS (
      SELECT user_address, MIN((started_at AT TIME ZONE 'UTC')::date) AS c
      FROM runs
      GROUP BY user_address
    ),
    ud AS (
      SELECT DISTINCT user_address, (started_at AT TIME ZONE 'UTC')::date AS d
      FROM runs
    ),
    per AS (
      SELECT
        fr.c,
        COUNT(DISTINCT fr.user_address)::int AS size,
        COUNT(DISTINCT ud.user_address) FILTER (WHERE ud.d = fr.c + 1)::int AS r1,
        COUNT(DISTINCT ud.user_address) FILTER (WHERE ud.d = fr.c + 7)::int AS r7,
        COUNT(DISTINCT ud.user_address) FILTER (WHERE ud.d = fr.c + 30)::int AS r30
      FROM fr
      LEFT JOIN ud
        ON ud.user_address = fr.user_address
       AND ud.d IN (fr.c + 1, fr.c + 7, fr.c + 30)
      GROUP BY fr.c
    ),
    days AS (
      SELECT gs::date AS day
      FROM generate_series(
        (SELECT MIN(c) FROM fr),
        (NOW() AT TIME ZONE 'UTC')::date,
        INTERVAL '1 day'
      ) AS gs
    )
    SELECT
      TO_CHAR(days.day, 'YYYY-MM-DD') AS "day",
      COALESCE(per.size, 0)::int AS size,
      COALESCE(per.r1, 0)::int AS r1,
      COALESCE(per.r7, 0)::int AS r7,
      COALESCE(per.r30, 0)::int AS r30
    FROM days
    LEFT JOIN per ON per.c = days.day
    ORDER BY days.day
  `);
  const cohorts = rows as unknown as CohortDay[];
  const today = new Date().toISOString().slice(0, 10);
  return poolRetention(cohorts, today);
}

// Past cohorts change only as their D-N day arrives: ten minutes is plenty.
const HISTORY_TTL_MS = 10 * 60_000;
const historyCache = createSharedCache<RetentionPoint[]>(HISTORY_TTL_MS, {
  serveStaleWhileRevalidating: true,
});

export async function GET() {
  const days = await historyCache.get("all", computeHistory);
  return NextResponse.json(
    { days },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
