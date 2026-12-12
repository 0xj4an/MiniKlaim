import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { createSharedCache } from "@/lib/sharedCache";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export type OnchainDay = { day: string; hexes: number; holders: number; txs: number };

/**
 * On-chain growth per UTC day for the chart on `/stats`: hexes on-chain and
 * holders as running totals, and mint transactions that day.
 *
 * `hexes` keeps only each block's current state: a recaptured block loses
 * its old mint date and gets the new one. So this is the current on-chain
 * map by the day each block was last settled, not a log of every mint. The
 * last running totals match the cards (hexes minted, holders).
 */
async function computeHistory(): Promise<OnchainDay[]> {
  const rows = await db.execute(sql`
    WITH h AS (
      SELECT (minted_at AT TIME ZONE 'UTC')::date AS d, owner_address, mint_tx_hash
      FROM hexes
      WHERE minted_at IS NOT NULL
    ),
    per AS (
      SELECT d, COUNT(*)::int AS hexes, COUNT(DISTINCT mint_tx_hash)::int AS txs
      FROM h
      GROUP BY d
    ),
    firsts AS (
      SELECT d, COUNT(*)::int AS n
      FROM (SELECT MIN(d) AS d FROM h GROUP BY owner_address) o
      GROUP BY d
    ),
    days AS (
      SELECT gs::date AS day
      FROM generate_series(
        (SELECT MIN(d) FROM h),
        (NOW() AT TIME ZONE 'UTC')::date,
        INTERVAL '1 day'
      ) AS gs
    )
    SELECT
      TO_CHAR(days.day, 'YYYY-MM-DD') AS "day",
      (SUM(COALESCE(per.hexes, 0)) OVER (ORDER BY days.day))::int AS hexes,
      (SUM(COALESCE(firsts.n, 0)) OVER (ORDER BY days.day))::int AS holders,
      COALESCE(per.txs, 0)::int AS txs
    FROM days
    LEFT JOIN per ON per.d = days.day
    LEFT JOIN firsts ON firsts.d = days.day
    ORDER BY days.day
  `);
  return rows as unknown as OnchainDay[];
}

const HISTORY_TTL_MS = 10 * 60_000;
const historyCache = createSharedCache<OnchainDay[]>(HISTORY_TTL_MS, {
  serveStaleWhileRevalidating: true,
});

export async function GET() {
  const days = await historyCache.get("all", computeHistory);
  return NextResponse.json(
    { days },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
