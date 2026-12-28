import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { NOVICE_MAX_BLOCKS } from "@/lib/league/rules";

type Exec = { execute: (q: SQL) => Promise<unknown> };

async function rows<T>(q: Exec, query: SQL): Promise<T[]> {
  return (await q.execute(query)) as unknown as T[];
}

/**
 * Lifetime blocks from which a novice seat is flagged: the same bar that
 * keeps a player out of novice from 2027-01-04 (rules.ts NOVICE_MAX_BLOCKS).
 */
export const EXPERIENCED_BLOCKS = NOVICE_MAX_BLOCKS;

export type SeatRow = {
  memberKey: string;
  level: string;
  idx: number;
  finalRank: number | null;
  score: number | null;
};

export type WeekCheck = {
  week: string;
  seats: number;
  /** One player seated more than once (by their current key). */
  duplicateSeats: { key: string; seats: SeatRow[] }[];
  /**
   * Seats under a key that is no longer the player's: a wallet that now has
   * a player row, or a player row that no longer exists. Runs of linked
   * wallets do not count toward such a seat.
   */
  staleKeys: (SeatRow & { kind: "address-now-player" | "player-gone"; currentKey: string | null })[];
  /** Novice seats of players with many blocks before the week (smurf case). */
  experiencedNovices: (SeatRow & { lifetimeBlocks: number; lastRunBefore: string | null })[];
};

/**
 * Checks a league week before its review (and before it closes, to catch
 * problems while they can still be fixed). Read only. A player is one player
 * however many wallets they link, so every check goes by the player's
 * current key and all their wallets.
 */
export async function checkWeek(
  week: string,
  { database = db, experiencedBlocks = EXPERIENCED_BLOCKS }: { database?: Exec; experiencedBlocks?: number } = {},
): Promise<WeekCheck> {
  const seated = await rows<{
    member_key: string;
    current_key: string | null;
    kind: "ok" | "address-now-player" | "player-gone";
    level: string;
    idx: number;
    final_rank: number | null;
    score: number | null;
  }>(
    database,
    sql`
    SELECT m.member_key, g.level, g.idx, m.final_rank, m.score,
      CASE
        WHEN m.member_key LIKE '0x%' THEN COALESCE(w.player_id::text, m.member_key)
        WHEN p.id IS NOT NULL THEN m.member_key
      END AS current_key,
      CASE
        WHEN m.member_key LIKE '0x%' AND w.player_id IS NOT NULL THEN 'address-now-player'
        WHEN m.member_key NOT LIKE '0x%' AND p.id IS NULL THEN 'player-gone'
        ELSE 'ok'
      END AS kind
    FROM league_members m
    JOIN league_groups g ON g.id = m.group_id
    LEFT JOIN LATERAL (
      SELECT x.player_id FROM player_wallets x
      WHERE x.address = m.member_key ORDER BY x.is_primary DESC LIMIT 1
    ) w ON true
    LEFT JOIN players p ON p.id::text = m.member_key
    WHERE m.week_start = ${week}
    ORDER BY g.position, m.final_rank NULLS LAST, m.member_key`,
  );
  const seat = (r: (typeof seated)[number]): SeatRow => ({
    memberKey: r.member_key,
    level: r.level,
    idx: r.idx,
    finalRank: r.final_rank,
    score: r.score,
  });

  const byKey = new Map<string, SeatRow[]>();
  for (const r of seated) {
    if (!r.current_key) continue;
    byKey.set(r.current_key, [...(byKey.get(r.current_key) ?? []), seat(r)]);
  }
  const duplicateSeats = [...byKey.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([key, list]) => ({ key, seats: list }));

  const staleKeys = seated
    .filter((r) => r.kind !== "ok")
    .map((r) => ({
      ...seat(r),
      kind: r.kind as "address-now-player" | "player-gone",
      currentKey: r.current_key,
    }));

  // Lifetime blocks before the week over every wallet of the seat's player.
  const novices = await rows<{
    member_key: string;
    level: string;
    idx: number;
    final_rank: number | null;
    score: number | null;
    lifetime: number;
    last_run: string | null;
  }>(
    database,
    sql`
    WITH seat AS (
      SELECT m.member_key, g.level, g.idx, m.final_rank, m.score
      FROM league_members m JOIN league_groups g ON g.id = m.group_id
      WHERE m.week_start = ${week} AND g.level = 'novice'
    ),
    wallets AS (
      SELECT s.member_key, s.member_key AS address FROM seat s WHERE s.member_key LIKE '0x%'
      UNION
      SELECT s.member_key, w2.address FROM seat s
      JOIN player_wallets w ON w.player_id::text = s.member_key OR w.address = s.member_key
      JOIN player_wallets w2 ON w2.player_id = w.player_id
    )
    SELECT s.member_key, s.level, s.idx, s.final_rank, s.score,
      COALESCE(sum(greatest(0, r.hexes_claimed + r.hexes_reinforced - r.late_after_close)), 0)::int AS lifetime,
      max(r.started_at)::text AS last_run
    FROM seat s
    LEFT JOIN wallets w ON w.member_key = s.member_key
    LEFT JOIN runs r ON r.user_address = w.address AND r.started_at < ${`${week}T00:00:00Z`}::timestamptz
    GROUP BY s.member_key, s.level, s.idx, s.final_rank, s.score
    HAVING COALESCE(sum(greatest(0, r.hexes_claimed + r.hexes_reinforced - r.late_after_close)), 0) >= ${experiencedBlocks}
    ORDER BY lifetime DESC`,
  );
  const experiencedNovices = novices.map((r) => ({
    memberKey: r.member_key,
    level: r.level,
    idx: r.idx,
    finalRank: r.final_rank,
    score: r.score,
    lifetimeBlocks: Number(r.lifetime),
    lastRunBefore: r.last_run,
  }));

  return { week, seats: seated.length, duplicateSeats, staleKeys, experiencedNovices };
}
