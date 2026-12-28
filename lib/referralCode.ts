import { and, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { playerWallets, players, runs, users } from "@/lib/db/schema";
import { localDay } from "@/lib/runs/streakMath";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

/** Saved on players.referred_src for an invite typed as the inviter's name. */
export const CODE_SOURCE = "code";

/** Code invites one inviter can take in 24 h; more are refused and logged (T&S). */
export const CODE_INVITES_PER_DAY = 10;

/** Different run days a player can have and still type a code (through the end of the 2nd). */
export const CODE_MAX_RUN_DAYS = 2;

export type CodeReferralResult = {
  saved: boolean;
  reason:
    | "saved"
    | "no-player"
    | "unknown-ref"
    | "self"
    | "loop"
    | "inviter-no-runs"
    | "inviter-cap"
    | "too-late"
    | "already-set";
};

const DAY_MS = 86_400_000;

/**
 * The invite fallback for a friend whose link was lost on the way (the link
 * opened in Chrome, MiniPay never got the ref): the friend types the
 * inviter's username. Saved through the same columns as a link, with
 * src "code" and the typed time as the click, so the crew rules and holds
 * (lib/crew/rules.ts: no-click, same-device, many-joins) treat it the same.
 *
 * Rules (Trust and Safety, 2026-12-28):
 * - once per player, the first one wins (link or code);
 * - never the player themself, across linked wallets;
 * - no loop: B cannot be the inviter of A when A invited B;
 * - the inviter has a finished run with counted blocks;
 * - at most CODE_INVITES_PER_DAY code invites per inviter in 24 h;
 * - only while the player's runs, across linked wallets, fall on at most
 *   2 different days (each run's day in its own time zone), through the end
 *   of the 2nd day. The link path's "no run in the last 30 days" does not
 *   apply: the friend may type the code after their first runs.
 */
export async function saveCodeReferral(
  database: Db,
  params: { address: string; ref: string; now?: Date },
): Promise<CodeReferralResult> {
  const now = params.now ?? new Date();
  const address = params.address.toLowerCase();
  const [mine] = await database
    .select({ playerId: playerWallets.playerId, referredBy: players.referredByPlayer })
    .from(playerWallets)
    .innerJoin(players, eq(players.id, playerWallets.playerId))
    .where(eq(playerWallets.address, address))
    .limit(1);
  if (!mine) return { saved: false, reason: "no-player" };

  const [sharer] = await database
    .select({ playerId: playerWallets.playerId, referredBy: players.referredByPlayer })
    .from(users)
    .innerJoin(playerWallets, eq(playerWallets.address, users.address))
    .innerJoin(players, eq(players.id, playerWallets.playerId))
    .where(eq(users.username, params.ref.toLowerCase()))
    .limit(1);
  if (!sharer) return { saved: false, reason: "unknown-ref" };
  if (sharer.playerId === mine.playerId) return { saved: false, reason: "self" };
  if (mine.referredBy) return { saved: false, reason: "already-set" };
  if (sharer.referredBy === mine.playerId) return { saved: false, reason: "loop" };

  // A finished run with blocks that count: late blocks and the guaranteed
  // first block (B104) left out, as for crew blocks (lib/crew/read.ts).
  const [counted] = await database
    .select({ id: runs.id })
    .from(runs)
    .innerJoin(playerWallets, eq(playerWallets.address, runs.userAddress))
    .where(
      and(
        eq(playerWallets.playerId, sharer.playerId),
        isNotNull(runs.endedAt),
        sql`${runs.hexesClaimed} - ${runs.lateAfterClose}
          - (SELECT count(*) FROM first_capture_grants g WHERE g.run_id = ${runs.id}) > 0`,
      ),
    )
    .limit(1);
  if (!counted) return { saved: false, reason: "inviter-no-runs" };

  if (tooLate(await runsOf(database, mine.playerId), now)) return { saved: false, reason: "too-late" };

  const [today] = await database
    .select({ n: sql<number>`count(*)::int` })
    .from(players)
    .where(
      and(
        eq(players.referredByPlayer, sharer.playerId),
        eq(players.referredSrc, CODE_SOURCE),
        gte(players.referredAt, new Date(now.getTime() - DAY_MS)),
      ),
    );
  if (Number(today?.n ?? 0) >= CODE_INVITES_PER_DAY) return { saved: false, reason: "inviter-cap" };

  const updated = await database
    .update(players)
    .set({
      referredByPlayer: sharer.playerId,
      referredAt: now,
      referredSrc: CODE_SOURCE,
      referredClickedAt: now,
    })
    .where(and(eq(players.id, mine.playerId), isNull(players.referredByPlayer)))
    .returning({ id: players.id });
  return updated.length > 0 ? { saved: true, reason: "saved" } : { saved: false, reason: "already-set" };
}

/** Start time and zone of every run of the player, across linked wallets. */
async function runsOf(database: Db, playerId: string) {
  return database
    .select({ startedAt: runs.startedAt, timeZone: runs.timeZone })
    .from(runs)
    .innerJoin(playerWallets, eq(playerWallets.address, runs.userAddress))
    .where(eq(playerWallets.playerId, playerId));
}

/**
 * Whether the app should offer the invite code field (GET /api/users/[address]
 * inviteCodeOpen): the player has no inviter yet and is inside the run-day
 * window, the same checks saveCodeReferral makes on the player's side. The
 * checks on the inviter (name, own name, loop, counted run, daily cap) need
 * the typed name, so a POST can still answer saved false.
 */
export async function inviteCodeOpen(
  database: Db,
  address: string,
  now: Date = new Date(),
): Promise<boolean> {
  const [mine] = await database
    .select({ playerId: playerWallets.playerId, referredBy: players.referredByPlayer })
    .from(playerWallets)
    .innerJoin(players, eq(players.id, playerWallets.playerId))
    .where(eq(playerWallets.address, address.toLowerCase()))
    .limit(1);
  // No player row yet: a brand-new wallet, and its first save makes one.
  if (!mine) return true;
  if (mine.referredBy) return false;
  return !tooLate(await runsOf(database, mine.playerId), now);
}

/**
 * True once the player is past the end of their 2nd different run day, or
 * has runs on more than 2 days. Each run's day is cut in its own time zone
 * (UTC when it has none), and "today" in the zone of the latest run.
 */
export function tooLate(
  list: { startedAt: Date; timeZone: string | null }[],
  now: Date,
): boolean {
  if (list.length === 0) return false;
  const sorted = [...list].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const days = [...new Set(sorted.map((r) => localDay(r.startedAt.getTime(), r.timeZone)))].sort();
  if (days.length > CODE_MAX_RUN_DAYS) return true;
  if (days.length < CODE_MAX_RUN_DAYS) return false;
  const latest = sorted[sorted.length - 1];
  return localDay(now.getTime(), latest.timeZone) > days[CODE_MAX_RUN_DAYS - 1];
}
