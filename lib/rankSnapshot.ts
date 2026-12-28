import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

/**
 * A snapshot older than this is not used: the rank falls back to the live
 * leaderboard ranking (lib/leaderboardRanking). Settle passes run about 5.5
 * minutes apart and skip two busy windows an hour, so 15 minutes means the
 * loop missed at least two passes.
 */
export const RANK_SNAPSHOT_MAX_AGE_MS = 15 * 60_000;

/**
 * Rebuild rank_snapshot whole: blocks held per ranking group, with the same
 * grouping as the leaderboard (a wallet's player id when it has one, else
 * the wallet; users only). Built by the settle loop, in its own process and
 * pool, so no player request pays for the aggregate over every block (1.3 s
 * idle at 1.16M blocks on 12-24). One transaction: a reader sees the old
 * snapshot or the new one, never half of it. Returns the groups written.
 */
export async function buildRankSnapshot(database: Db): Promise<number> {
  return database.transaction(async (tx) => {
    await tx.execute(sql`delete from rank_snapshot`);
    const rows = (await tx.execute(sql`
      insert into rank_snapshot (group_key, hex_count, built_at)
      select gm.group_key, sum(pa.n)::int, now()
      from (
        select
          u.address,
          coalesce(
            (select pw.player_id::text from player_wallets pw where pw.address = u.address limit 1),
            u.address
          ) as group_key
        from users u
      ) gm
      join (
        select owner_address as address, count(*) as n from hexes group by owner_address
      ) pa on pa.address = gm.address
      group by gm.group_key
      returning 1
    `)) as unknown as unknown[];
    return rows.length;
  });
}

/**
 * The rank of a player holding `hexCount` blocks (read live), against the
 * snapshot: groups with strictly more blocks go ahead, the player's own
 * group never does (its snapshot count may be older). The same rule as
 * rankForCount. Null when the snapshot is empty or too old.
 */
export async function rankFromSnapshot(
  database: Db,
  wallet: string,
  hexCount: number,
  maxAgeMs = RANK_SNAPSHOT_MAX_AGE_MS,
): Promise<number | null> {
  const lower = wallet.toLowerCase();
  const rows = (await database.execute(sql`
    select
      count(*) filter (
        where s.hex_count > ${hexCount}
          and s.group_key <> coalesce(
            (select pw.player_id::text from player_wallets pw where pw.address = ${lower} limit 1),
            ${lower}
          )
      )::int as "ahead",
      count(*)::int as "groups",
      coalesce(extract(epoch from now() - max(s.built_at)) * 1000, 0)::float8 as "ageMs"
    from rank_snapshot s
  `)) as unknown as Array<{ ahead: number; groups: number; ageMs: number }>;
  const r = rows[0];
  if (!r || r.groups === 0 || r.ageMs > maxAgeMs) return null;
  return r.ahead + 1;
}
