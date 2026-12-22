import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  fairConquests,
  MIN_LOGGED_FOR_SCALING,
} from "@/lib/fairConquestsRule";
import { conquestsOf } from "@/lib/playerConquests";

export { fairConquests, MIN_LOGGED_FOR_SCALING };

/**
 * How close in time a victim's run must be to a capture for the two players
 * to count as running together. A run is "open" at the capture when it started
 * at or before it and its end (or last claim, for a run still going) is no more
 * than this before it.
 */
export const COMPANION_WINDOW_MINUTES = 10;

/**
 * Captures by these wallets logged since hex_losses began, and how many of
 * them hit a player who was running at the same time (B055, "travel
 * companion" rule).
 *
 * Two phones carried on the same walk take each other's blocks on every
 * step, so the pair farms conquests without meeting a rival: on 21 Dec 2026
 * T&S found two players with 45 overlapping runs who got all
 * their logged conquests from each other. Run paths are not kept, so time
 * overlap is the signal: a victim with a run open, on any of their linked
 * wallets, at the moment of the capture.
 *
 * Only captures: users.conquests counts a block taken, never an attack
 * (strengthClaim adds a conquest on "capture" only).
 *
 * Only badge gating reads this. Capture rules, users.conquests and the
 * leaderboard are unchanged.
 */
export async function companionCaptures(
  addresses: string[],
): Promise<{ logged: number; companion: number }> {
  if (addresses.length === 0) return { logged: 0, companion: 0 };
  const list = sql.join(
    addresses.map((a) => sql`${a}`),
    sql`, `,
  );
  // The victim's linked wallets are listed once (vw), not per capture: the
  // old form ORed a player_wallets subquery into the runs lookup, which kept
  // runs_user_address_started_at_idx out and took over 60 s for a player with
  // 4,000 captures (B084, 22 Dec 2026). Same count, 0.55 s on prod.
  const rows = (await db.execute(sql`
    WITH l AS (
      SELECT victim, created_at FROM hex_losses
      WHERE kind = 'capture'
        AND actor IN (${list})
        AND victim NOT IN (${list})
    ), v AS (
      SELECT DISTINCT victim FROM l
    ), vw AS (
      SELECT v.victim, v.victim AS address FROM v
      UNION
      SELECT v.victim, w2.address FROM v
        JOIN player_wallets w1 ON w1.address = v.victim
        JOIN player_wallets w2 ON w2.player_id = w1.player_id
    )
    SELECT count(*)::int AS logged,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM vw JOIN runs r ON r.user_address = vw.address
        WHERE vw.victim = l.victim
          AND r.started_at <= l.created_at
          AND coalesce(r.ended_at, r.last_claim_at, r.started_at)
              >= l.created_at - make_interval(mins => ${COMPANION_WINDOW_MINUTES})
      ))::int AS companion
    FROM l
  `)) as unknown as { logged: number; companion: number }[];
  return {
    logged: Number(rows[0]?.logged ?? 0),
    companion: Number(rows[0]?.companion ?? 0),
  };
}

/**
 * The badge count from a total already read and the capture log, for the
 * profile routes. A log that could not be read gives 0, so a gated badge shows
 * locked rather than unlocked on an unchecked count.
 */
export function fairConquestsFrom(
  total: number,
  log: { logged: number; companion: number } | null,
): number {
  return log ? fairConquests(total, log.logged, log.companion) : 0;
}

/**
 * Conquests that count for the conquest badges gated by B055 (68, 79, 80):
 * the player's conquests across linked wallets, scaled down by the share of
 * their logged captures that were companion captures.
 */
export async function fairConquestsOf(addresses: string[]): Promise<number> {
  const [total, log] = await Promise.all([
    conquestsOf(addresses),
    companionCaptures(addresses),
  ]);
  return fairConquests(total, log.logged, log.companion);
}
