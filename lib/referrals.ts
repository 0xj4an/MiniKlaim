import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { playerWallets, players, runs, users } from "@/lib/db/schema";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

export type ReferralResult = {
  saved: boolean;
  reason: "saved" | "no-player" | "unknown-ref" | "self" | "has-runs" | "already-set";
};

/**
 * Remember which player's shared link brought a new player (attribution only,
 * no reward). `ref` is the sharer's username. Saved once: the first one wins,
 * never for the sharer themself, and only while the new player has no run.
 */
export async function saveReferral(
  database: Db,
  params: { address: string; ref: string; now?: Date },
): Promise<ReferralResult> {
  const address = params.address.toLowerCase();
  const [mine] = await database
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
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
    .set({ referredByPlayer: sharer.playerId, referredAt: params.now ?? sql`now()` })
    .where(and(eq(players.id, mine.playerId), isNull(players.referredByPlayer)))
    .returning({ id: players.id });
  return updated.length > 0 ? { saved: true, reason: "saved" } : { saved: false, reason: "already-set" };
}
