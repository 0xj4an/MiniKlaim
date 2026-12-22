import { sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import { formatEther, parseEther } from "viem";
import { createLogger } from "@/lib/logger";
import {
  badgesWithinBudget,
  type BudgetFit,
  hexesWithinBudget,
  sponsorBadgeDailyCeloCap,
  sponsorDailyCeloCap,
} from "@/lib/onchain/sponsorRules";
import { createSharedCache } from "@/lib/sharedCache";

/**
 * The daily CELO ceiling on sponsored claim gas (B021): what was spent today
 * and how many hexes still fit. The rules are pure, in sponsorRules; this is
 * the database and chain reads around them. Kept apart from sponsor.ts so the
 * backlog job, which talks raw postgres, can use it too.
 */

const log = createLogger("onchain:sponsorBudget");

type Db = PostgresJsDatabase<Record<string, never>>;

/** CELO wei spent today (UTC), in total and by the given wallets. */
export type SpendToday = { totalWei: bigint; playerWei: bigint };

/**
 * Which sponsored spend a ceiling counts. `claims` is block claims (B021):
 * the claim path's `hexes` rows and the backlog job's `backlog` rows.
 * `badges` is badge mints. Each has its own ceiling.
 */
export type SpendKind = "claims" | "badges";

const KINDS: Record<SpendKind, string[]> = {
  claims: ["hexes", "backlog"],
  badges: ["badges"],
};

function toWei(cap: number | null): bigint | null {
  return cap === null ? null : parseEther(cap.toFixed(18));
}

/** The claim ceiling in wei, or null when none is set. */
export function dailyCapWei(): bigint | null {
  return toWei(sponsorDailyCeloCap());
}

/** The badge ceiling in wei, or null when none is set. */
export function badgeCapWei(): bigint | null {
  return toWei(sponsorBadgeDailyCeloCap());
}

function lower(wallets: string[]): string[] {
  return wallets.map((w) => w.toLowerCase());
}

/** Today's spend, through drizzle (the web routes and the retry cron). */
export async function sponsorSpendToday(
  db: Db,
  wallets: string[],
  kind: SpendKind = "claims",
): Promise<SpendToday> {
  const ws = lower(wallets);
  const player =
    ws.length > 0
      ? sql`coalesce(sum(fee_wei) FILTER (WHERE user_address IN (${sql.join(
          ws.map((w) => sql`${w}`),
          sql`, `,
        )})), 0)::text`
      : sql`'0'`;
  const rows = (await db.execute(sql`
    SELECT coalesce(sum(fee_wei), 0)::text AS total, ${player} AS player
    FROM sponsored_mints
    WHERE kind IN (${sql.join(
      KINDS[kind].map((k) => sql`${k}`),
      sql`, `,
    )})
      AND created_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'
  `)) as unknown as Array<{ total: string; player: string }>;
  const row = rows[0];
  return {
    totalWei: BigInt(row?.total ?? "0"),
    playerWei: BigInt(row?.player ?? "0"),
  };
}

/** Today's claim spend, through raw postgres (the backlog job). */
export async function sponsorSpendTodayRaw(
  pg: postgres.Sql,
  wallets: string[],
): Promise<SpendToday> {
  const ws = lower(wallets);
  const [row] = await pg<{ total: string; player: string }[]>`
    SELECT coalesce(sum(fee_wei), 0)::text AS total,
      coalesce(sum(fee_wei) FILTER (WHERE user_address = ANY(${ws})), 0)::text AS player
    FROM sponsored_mints
    WHERE kind = ANY(${KINDS.claims})
      AND created_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`;
  return {
    totalWei: BigInt(row?.total ?? "0"),
    playerWei: BigInt(row?.player ?? "0"),
  };
}

/**
 * Hexes that still fit today under `capWei`. Any read that fails answers
 * zero: with a ceiling set, a claim we cannot price is deferred, which costs
 * the player a day's wait and never a charge.
 */
export async function hexesFitToday(opts: {
  capWei: bigint;
  recorded: boolean;
  spend: () => Promise<SpendToday>;
  gasPrice: () => Promise<bigint>;
}): Promise<BudgetFit> {
  try {
    const [spend, gasPrice] = await Promise.all([opts.spend(), opts.gasPrice()]);
    return hexesWithinBudget({
      capWei: opts.capWei,
      spentWei: spend.totalWei,
      playerSpentWei: spend.playerWei,
      gasPrice,
      recorded: opts.recorded,
    });
  } catch (e) {
    log.warn("sponsor budget unreadable; deferring", {
      error: e instanceof Error ? e.message.slice(0, 180) : String(e),
    });
    return { hexes: 0, by: "global" };
  }
}

/**
 * Badges that still fit today under `capWei`. Any read that fails answers
 * zero, as for blocks: the player is told to come back tomorrow or pay, and
 * the relayer is never spent against a number nobody could read.
 */
export async function badgesFitToday(opts: {
  capWei: bigint;
  spend: () => Promise<SpendToday>;
  gasPrice: () => Promise<bigint>;
}): Promise<number> {
  try {
    const [spend, gasPrice] = await Promise.all([opts.spend(), opts.gasPrice()]);
    return badgesWithinBudget({
      capWei: opts.capWei,
      spentWei: spend.totalWei,
      gasPrice,
    });
  } catch (e) {
    log.warn("badge budget unreadable; refusing", {
      error: e instanceof Error ? e.message.slice(0, 180) : String(e),
    });
    return 0;
  }
}

/** What /api/health shows as `sponsor_today`. */
export type SponsorToday = {
  spentCelo: number;
  capCelo: number | null;
  /** Runs waiting on the ceiling, whatever day they were deferred. */
  deferred: number;
  /** Badge mint gas today against its own ceiling. */
  badges: { spentCelo: number; capCelo: number | null };
};

function celo(wei: bigint): number {
  return Number(Number(formatEther(wei)).toFixed(4));
}

const todayCache = createSharedCache<SponsorToday>(60_000, {
  serveStaleWhileRevalidating: true,
});

export function sponsorToday(db: Db): Promise<SponsorToday> {
  return todayCache.get("today", async () => {
    const [spend, badgeSpend, rows] = await Promise.all([
      sponsorSpendToday(db, []),
      sponsorSpendToday(db, [], "badges"),
      db.execute(
        sql`SELECT count(*)::int AS n FROM runs WHERE mint_status = 'sponsor_deferred'`,
      ) as unknown as Promise<Array<{ n: number }>>,
    ]);
    return {
      spentCelo: celo(spend.totalWei),
      capCelo: sponsorDailyCeloCap(),
      deferred: rows[0]?.n ?? 0,
      badges: {
        spentCelo: celo(badgeSpend.totalWei),
        capCelo: sponsorBadgeDailyCeloCap(),
      },
    };
  });
}
