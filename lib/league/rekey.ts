import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import { addWeeks, VOLUME_WEEKS, weekStartOf } from "@/lib/league/rules";

const log = createLogger("league:rekey");

type Exec = { execute: (q: SQL) => Promise<unknown> };

async function rows<T>(q: Exec, query: SQL): Promise<T[]> {
  return (await q.execute(query)) as unknown as T[];
}

/** One league row of a player under one of its keys. */
export type KeyRow = {
  weekStart: string;
  memberKey: string;
  levelRank: number;
  volume: number | null;
  finalRank: number | null;
  joinedAt: Date;
};

/**
 * The row a player keeps when one week holds it under two keys: the Monday
 * seat (it has a volume) over a mid-week join, then the higher level, then
 * the better finish, then the earlier seat.
 */
export function keepRow(list: KeyRow[]): KeyRow {
  return [...list].sort(
    (a, b) =>
      Number(a.volume === null) - Number(b.volume === null) ||
      a.levelRank - b.levelRank ||
      (a.finalRank ?? Infinity) - (b.finalRank ?? Infinity) ||
      a.joinedAt.getTime() - b.joinedAt.getTime(),
  )[0];
}

/** One change in a week: the row kept (now under `to`) and the keys dropped. */
export type RekeyAction = {
  weekStart: string;
  kept: string;
  dropped: string[];
  to: string;
};

export type RekeyResult = {
  moved: number;
  dropped: number;
  actions: RekeyAction[];
};

/** Thrown inside a dry run's transaction so nothing it did is kept. */
class DryRun extends Error {
  constructor(readonly result: RekeyResult) {
    super("dry run");
  }
}

/**
 * Move a player's league rows from keys it no longer has to its current key,
 * for the open week and the 4 weeks before it, so its seat, podiums and
 * level floor follow it. The member key is the player id, or the wallet when
 * it has no player row (lib/league/buildWeek.ts RUN_KEYS), so it changes when
 * a wallet gets its first player row or is linked onto another player, and
 * the rows under the old key would be left with no one behind them. Where
 * one week holds both keys, `keepRow` picks the row that stays. With
 * `dryRun` the same changes are worked out and rolled back.
 */
export async function rekeyLeague(
  fromKeys: string[],
  toKey: string,
  {
    now = new Date(),
    database = db,
    dryRun = false,
  }: { now?: Date; database?: typeof db; dryRun?: boolean } = {},
): Promise<RekeyResult> {
  const from = Array.from(new Set(fromKeys.filter((k) => k && k !== toKey)));
  if (from.length === 0) return { moved: 0, dropped: 0, actions: [] };
  const week = weekStartOf(now);
  const since = addWeeks(week, -VOLUME_WEEKS);
  const keys = sql.join(
    [...from, toKey].map((k) => sql`${k}`),
    sql`, `,
  );
  // Most key changes are a new wallet with no league rows: skip the locks,
  // which would make a player request wait out a Monday build in flight.
  const any = await rows<{ one: number }>(
    database,
    sql`
    SELECT 1 AS one FROM league_members
    WHERE member_key IN (${sql.join(
      from.map((k) => sql`${k}`),
      sql`, `,
    )}) AND week_start >= ${since}
    LIMIT 1`,
  );
  if (any.length === 0) return { moved: 0, dropped: 0, actions: [] };
  const work = database.transaction(async (tx) => {
    // The Monday build's lock first (so a build in flight lands before we
    // read), then the lock a mid-week join takes, so no row lands under
    // either key meanwhile. Neither the build nor a join takes the other.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`league:${week}`}))`,
    );
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`league-join:${week}`}))`,
    );
    const found = await rows<{
      week_start: string;
      member_key: string;
      level_rank: number;
      volume: number | null;
      final_rank: number | null;
      joined_at: string | Date;
    }>(
      tx,
      sql`
      SELECT m.week_start::text AS week_start, m.member_key, g.level_rank, m.volume,
        m.final_rank, m.joined_at
      FROM league_members m JOIN league_groups g ON g.id = m.group_id
      WHERE m.member_key IN (${keys}) AND m.week_start >= ${since}
      ORDER BY m.week_start`,
    );
    const byWeek = new Map<string, KeyRow[]>();
    for (const r of found) {
      const row: KeyRow = {
        weekStart: r.week_start,
        memberKey: r.member_key,
        levelRank: Number(r.level_rank),
        volume: r.volume === null ? null : Number(r.volume),
        finalRank: r.final_rank === null ? null : Number(r.final_rank),
        joinedAt: new Date(r.joined_at),
      };
      byWeek.set(row.weekStart, [...(byWeek.get(row.weekStart) ?? []), row]);
    }
    let moved = 0;
    let dropped = 0;
    const actions: RekeyAction[] = [];
    for (const [weekStart, list] of byWeek) {
      const keep = keepRow(list);
      const gone = list.filter((r) => r !== keep);
      if (gone.length > 0 || keep.memberKey !== toKey) {
        actions.push({
          weekStart,
          kept: keep.memberKey,
          dropped: gone.map((r) => r.memberKey),
          to: toKey,
        });
      }
      for (const r of gone) {
        await tx.execute(sql`
          DELETE FROM league_members
          WHERE week_start = ${weekStart} AND member_key = ${r.memberKey}`);
        dropped += 1;
      }
      if (keep.memberKey !== toKey) {
        await tx.execute(sql`
          UPDATE league_members SET member_key = ${toKey}
          WHERE week_start = ${weekStart} AND member_key = ${keep.memberKey}`);
        moved += 1;
      }
    }
    const result = { moved, dropped, actions };
    if (dryRun) throw new DryRun(result);
    if (moved + dropped > 0)
      log.info("league rows re-keyed", { weeks: byWeek.size, moved, dropped });
    return result;
  });
  try {
    return await work;
  } catch (e) {
    if (e instanceof DryRun) return e.result;
    throw e;
  }
}

/**
 * Same as `rekeyLeague`, for the paths that change a player key (first player
 * row, wallet link): a failure is logged and never fails the caller, since
 * the key change itself has already happened.
 */
export async function rekeyLeagueQuietly(
  fromKeys: string[],
  toKey: string,
): Promise<void> {
  try {
    await rekeyLeague(fromKeys, toKey);
  } catch (e) {
    log.error("league re-key failed", {
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** A key left behind by a key change before re-keying existed, and where it goes. */
export type StaleKey = {
  from: string;
  to: string | null;
  why: "address-now-player" | "player-gone";
  weeks: string[];
  /** For a gone player: every player that could be its successor. */
  candidates?: string[];
};

/**
 * Keys in the open week and the 4 before it that no longer have anyone
 * behind them, for scripts/league-rekey.ts. A wallet address that has a
 * player row now goes to that player. A player id with no player row was
 * merged away by a wallet link, which kept no record of where to, so it is
 * matched by its Monday volume: the players with a set of wallets whose
 * blocks in that week's 4-week window add up to it exactly. Only a single
 * match gets a `to`; the rest are listed for a person to look at.
 */
export async function findStaleKeys({
  now = new Date(),
  database = db,
}: { now?: Date; database?: Exec } = {}): Promise<StaleKey[]> {
  const week = weekStartOf(now);
  const since = addWeeks(week, -VOLUME_WEEKS);
  const out: StaleKey[] = [];

  const addressed = await rows<{
    member_key: string;
    player_id: string;
    weeks: string[];
  }>(
    database,
    sql`
    SELECT m.member_key, pw.player_id::text AS player_id,
      array_agg(DISTINCT m.week_start::text ORDER BY m.week_start::text) AS weeks
    FROM league_members m
    JOIN LATERAL (
      SELECT w.player_id FROM player_wallets w WHERE w.address = m.member_key
      ORDER BY w.is_primary DESC LIMIT 1
    ) pw ON true
    WHERE m.week_start >= ${since}
    GROUP BY m.member_key, pw.player_id`,
  );
  for (const r of addressed) {
    out.push({
      from: r.member_key,
      to: r.player_id,
      why: "address-now-player",
      weeks: r.weeks,
    });
  }

  const gone = await rows<{
    member_key: string;
    week_start: string;
    volume: number | null;
  }>(
    database,
    sql`
    SELECT m.member_key, m.week_start::text AS week_start, m.volume
    FROM league_members m
    WHERE m.week_start >= ${since}
      AND m.member_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND NOT EXISTS (SELECT 1 FROM players p WHERE p.id::text = m.member_key)
    ORDER BY m.member_key, m.week_start`,
  );
  const byKey = new Map<
    string,
    { weeks: string[]; seats: { week: string; volume: number }[] }
  >();
  for (const r of gone) {
    const e = byKey.get(r.member_key) ?? { weeks: [], seats: [] };
    e.weeks.push(r.week_start);
    if (r.volume !== null)
      e.seats.push({ week: r.week_start, volume: Number(r.volume) });
    byKey.set(r.member_key, e);
  }
  for (const [key, e] of byKey) {
    let matches: Set<string> | null = null;
    for (const seat of e.seats) {
      const found = await playersWithVolume(database, seat.week, seat.volume);
      matches = matches
        ? new Set([...matches].filter((p) => found.has(p)))
        : found;
    }
    const list = matches ? [...matches].sort() : [];
    out.push({
      from: key,
      to: list.length === 1 ? list[0] : null,
      why: "player-gone",
      weeks: e.weeks,
      candidates: list,
    });
  }
  return out;
}

/** Players with some set of wallets whose blocks before `week` add up to `volume`. */
async function playersWithVolume(
  q: Exec,
  week: string,
  volume: number,
): Promise<Set<string>> {
  const from = `${addWeeks(week, -VOLUME_WEEKS)}T00:00:00.000Z`;
  const to = `${week}T00:00:00.000Z`;
  const found = await rows<{ player_id: string; v: number }>(
    q,
    sql`
    SELECT w.player_id::text AS player_id, sum(greatest(0,
      r.hexes_claimed + r.hexes_reinforced - r.late_after_close))::int AS v
    FROM runs r JOIN player_wallets w ON w.address = r.user_address
    WHERE r.started_at >= ${from} AND r.started_at < ${to} AND r.ended_at IS NOT NULL
    GROUP BY w.player_id, w.address`,
  );
  const perPlayer = new Map<string, number[]>();
  for (const r of found)
    perPlayer.set(r.player_id, [
      ...(perPlayer.get(r.player_id) ?? []),
      Number(r.v),
    ]);
  const out = new Set<string>();
  for (const [player, vols] of perPlayer) {
    if (vols.length > 8) continue;
    for (let mask = 1; mask < 1 << vols.length; mask++) {
      let sum = 0;
      for (let i = 0; i < vols.length; i++) if (mask & (1 << i)) sum += vols[i];
      if (sum === volume) {
        out.add(player);
        break;
      }
    }
  }
  return out;
}
