import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { playerWallets, players, runs, users } from "@/lib/db/schema";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

export type ReferralResult = {
  saved: boolean;
  reason: "saved" | "no-player" | "unknown-ref" | "self" | "created-before-click" | "has-runs" | "already-set";
};

/** A player made this long before the click still counts (clock drift, slow first load). */
export const CREATED_BEFORE_CLICK_SLACK_MS = 5 * 60_000;

/**
 * Remember which player's shared link brought a new player (attribution only,
 * no reward). `ref` is the sharer's username. Saved once: the first one wins,
 * never for the sharer themself, and only while the new player has no run.
 * With a click time, a player that existed well before the click was not
 * brought by it.
 */
export async function saveReferral(
  database: Db,
  params: {
    address: string;
    ref: string;
    src?: string | null;
    clickedAt?: Date | null;
    now?: Date;
  },
): Promise<ReferralResult> {
  const address = params.address.toLowerCase();
  const [mine] = await database
    .select({ playerId: playerWallets.playerId, createdAt: players.createdAt })
    .from(playerWallets)
    .innerJoin(players, eq(players.id, playerWallets.playerId))
    .where(eq(playerWallets.address, address))
    .limit(1);
  if (!mine) return { saved: false, reason: "no-player" };

  const [sharer] = await database
    .select({ playerId: playerWallets.playerId })
    .from(users)
    .innerJoin(playerWallets, eq(playerWallets.address, users.address))
    .where(eq(users.username, params.ref.toLowerCase()))
    .limit(1);
  if (!sharer) return { saved: false, reason: "unknown-ref" };
  if (sharer.playerId === mine.playerId) return { saved: false, reason: "self" };
  if (
    params.clickedAt &&
    mine.createdAt.getTime() < params.clickedAt.getTime() - CREATED_BEFORE_CLICK_SLACK_MS
  ) {
    return { saved: false, reason: "created-before-click" };
  }

  const wallets = await database
    .select({ address: playerWallets.address })
    .from(playerWallets)
    .where(eq(playerWallets.playerId, mine.playerId));
  const [played] = await database
    .select({ id: runs.id })
    .from(runs)
    .where(inArray(runs.userAddress, [address, ...wallets.map((w) => w.address.toLowerCase())]))
    .limit(1);
  if (played) return { saved: false, reason: "has-runs" };

  const updated = await database
    .update(players)
    .set({
      referredByPlayer: sharer.playerId,
      referredAt: params.now ?? sql`now()`,
      referredSrc: params.src ?? null,
      referredClickedAt: params.clickedAt ?? null,
    })
    .where(and(eq(players.id, mine.playerId), isNull(players.referredByPlayer)))
    .returning({ id: players.id });
  return updated.length > 0 ? { saved: true, reason: "saved" } : { saved: false, reason: "already-set" };
}
