import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { createSharedCache } from "@/lib/sharedCache";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export type ActiveDay = { day: string; dau: number; wau: number; mau: number };

/**
 * DAU, WAU and MAU for every UTC day since the first run, for the charts on
 * `/stats`. Same definition as the cards there (a wallet that started a run),
 * but on calendar days: the cards are rolling 24 h / 7 d / 30 d windows that
 * end now, so today's point here is a partial day and reads lower.
 *
 * Runs collapse to one row per wallet and day first, so the window join
 * walks a few thousand rows per day instead of every run.
 */
async function computeHistory(): Promise<ActiveDay[]> {
  const rows = await db.execute(sql`
    WITH ud AS (
      SELECT DISTINCT user_address, (started_at AT TIME ZONE 'UTC')::date AS d
      FROM runs
    ),
    days AS (
      SELECT gs::date AS day
      FROM generate_series(
        (SELECT MIN(d) FROM ud),
        (NOW() AT TIME ZONE 'UTC')::date,
        INTERVAL '1 day'
      ) AS gs
    )
    SELECT
      TO_CHAR(days.day, 'YYYY-MM-DD') AS "day",
      COUNT(DISTINCT ud.user_address) FILTER (WHERE ud.d = days.day)::int AS dau,
      COUNT(DISTINCT ud.user_address) FILTER (WHERE ud.d > days.day - 7)::int AS wau,
      COUNT(DISTINCT ud.user_address)::int AS mau
    FROM days
    LEFT JOIN ud ON ud.d > days.day - 30 AND ud.d <= days.day
    GROUP BY days.day
    ORDER BY days.day
  `);
  return rows as unknown as ActiveDay[];
}

// Past days never change and today moves slowly: ten minutes is plenty.
const HISTORY_TTL_MS = 10 * 60_000;
const historyCache = createSharedCache<ActiveDay[]>(HISTORY_TTL_MS, {
  serveStaleWhileRevalidating: true,
});

export async function GET() {
  const days = await historyCache.get("all", computeHistory);
  return NextResponse.json(
    { days },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
