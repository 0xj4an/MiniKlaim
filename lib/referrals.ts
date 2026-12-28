import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { playerWallets, players, runs, users } from "@/lib/db/schema";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

export type ReferralResult = {
  saved: boolean;
  reason:
    | "saved"
    | "no-player"
    | "unknown-ref"
    | "self"
    | "no-click"
    | "created-before-click"
    | "has-runs"
    | "already-set";
};

/** A player made this long before the click still counts (clock drift, slow first load). */
export const CREATED_BEFORE_CLICK_SLACK_MS = 5 * 60_000;

/** A player with a run this close before the click is active and cannot join a crew (B016 v3). */
export const ACTIVE_WITHIN_MS = 30 * 86_400_000;

/**
 * Remember which player's shared link brought a player into the sharer's
 * crew. `ref` is the sharer's username. Saved once: the first one wins (no
 * switching), never for the sharer themself. Crew v1 (B016) rules:
 * - a click time is required (the client sends it, at most 7 days old);
 * - a player who ran in the 30 days before the click cannot join;
 * - a lapsed player (runs, but none in the 30 days before) can, and counts
 *   from the join;
 * - a player who never ran before the click must have been made after it.
 * Only runs from before the click count: the friend's own first runs come
 * after it, and the phone may send the ref only once they have started
 * playing. Counting those runs refused every new player (0 saved of 7
 * landings by 12-25, B016-share-2). The same 5 min of slack covers a phone
 * clock that runs ahead of the server's.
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
  if (!params.clickedAt) return { saved: false, reason: "no-click" };

  const wallets = await database
    .select({ address: playerWallets.address })
    .from(playerWallets)
    .where(eq(playerWallets.playerId, mine.playerId));
  const before = new Date(params.clickedAt.getTime() - CREATED_BEFORE_CLICK_SLACK_MS);
  const [last] = await database
    .select({ startedAt: runs.startedAt })
    .from(runs)
    .where(
      and(
        inArray(runs.userAddress, [address, ...wallets.map((w) => w.address.toLowerCase())]),
        lt(runs.startedAt, before),
      ),
    )
    .orderBy(desc(runs.startedAt))
    .limit(1);
  if (last && last.startedAt.getTime() > params.clickedAt.getTime() - ACTIVE_WITHIN_MS) {
    return { saved: false, reason: "has-runs" };
  }
  if (
    !last &&
    mine.createdAt.getTime() < params.clickedAt.getTime() - CREATED_BEFORE_CLICK_SLACK_MS
  ) {
    return { saved: false, reason: "created-before-click" };
  }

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
