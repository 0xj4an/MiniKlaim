import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import {
  addWeeks,
  FIRST_LEAGUE_WEEK,
  floorFrom,
  isPodium,
  type Level,
  levelRank,
  planGroups,
  type Promotion,
  rankGroup,
  type ScoreRow,
  GROUP_MAX,
  NOVICE_MAX_BLOCKS,
  noviceFloorApplies,
  VOLUME_WEEKS,
  weekBounds,
} from "@/lib/league/rules";

const log = createLogger("league:build");

/** What drizzle's postgres-js session hands back from `execute`. */
type Exec = { execute: (q: SQL) => Promise<unknown> };

async function rows<T>(q: Exec, query: SQL): Promise<T[]> {
  return (await q.execute(query)) as unknown as T[];
}

/**
 * The member key of every run: the wallet's player id, or the wallet itself
 * when it has no player row. Linked wallets therefore count as one player.
 */
const RUN_KEYS = sql`
  SELECT r.*, COALESCE(pw.player_id::text, r.user_address) AS member_key
  FROM runs r
  LEFT JOIN LATERAL (
    SELECT w.player_id FROM player_wallets w
    WHERE w.address = r.user_address ORDER BY w.is_primary DESC LIMIT 1
  ) pw ON true`;

/**
 * Blocks a run brings to a league week: captured plus reinforced, the same
 * count the challenge's block mission uses, less late blocks that landed
 * after the week's challenge had closed. Blocks over a mode's speed ceiling
 * were never captured, so the fair-play rules (B024) are already applied.
 */
const RUN_BLOCKS = sql`greatest(0, k.hexes_claimed + k.hexes_reinforced - k.late_after_close)`;

/**
 * Scores of a week for the given member keys. `final` counts only runs that
 * ended by Sunday 23:59:59Z, as the challenge does; live also counts the run
 * a player is on right now.
 */
export async function weekScores(
  q: Exec,
  weekStart: string,
  keys: string[],
  mode: "live" | "final",
): Promise<Map<string, ScoreRow>> {
  const out = new Map<string, ScoreRow>();
  for (const key of keys) {
    out.set(key, { key, score: 0, daysPlayed: 0, reachedAt: null, played: false });
  }
  if (keys.length === 0) return out;
  const { start, end } = weekBounds(weekStart);
  const ended =
    mode === "final"
      ? sql`k.ended_at IS NOT NULL AND k.ended_at <= ${end.toISOString()}`
      : sql`(k.ended_at IS NULL OR k.ended_at <= ${end.toISOString()})`;
  const found = await rows<{
    member_key: string;
    score: number;
    days: number;
    reached_at: string | Date | null;
  }>(
    q,
    sql`
    SELECT k.member_key,
      sum(${RUN_BLOCKS})::int AS score,
      count(DISTINCT (k.started_at AT TIME ZONE 'UTC')::date)::int AS days,
      max(COALESCE(k.ended_at, k.last_claim_at, k.started_at))
        FILTER (WHERE ${RUN_BLOCKS} > 0) AS reached_at
    FROM (${RUN_KEYS}) k
    WHERE k.started_at >= ${start.toISOString()} AND k.started_at <= ${end.toISOString()}
      AND ${ended}
      AND k.member_key IN (${sql.join(
        keys.map((key) => sql`${key}`),
        sql`, `,
      )})
    GROUP BY k.member_key`,
  );
  for (const r of found) {
    out.set(r.member_key, {
      key: r.member_key,
      score: Number(r.score),
      daysPlayed: Number(r.days),
      reachedAt: r.reached_at ? new Date(r.reached_at) : null,
      played: true,
    });
  }
  return out;
}

/** Players who ran in the 4 weeks before the week, with their blocks. */
async function candidates(q: Exec, weekStart: string): Promise<{ key: string; volume: number }[]> {
  const from = weekBounds(addWeeks(weekStart, -VOLUME_WEEKS)).start;
  const to = weekBounds(weekStart).start;
  const found = await rows<{ member_key: string; volume: number }>(
    q,
    sql`
    SELECT k.member_key, sum(${RUN_BLOCKS})::int AS volume
    FROM (${RUN_KEYS}) k
    WHERE k.started_at >= ${from.toISOString()} AND k.started_at < ${to.toISOString()}
      AND k.ended_at IS NOT NULL
    GROUP BY k.member_key`,
  );
  return found.map((r) => ({ key: r.member_key, volume: Number(r.volume) }));
}

/**
 * Write the final ranks of a week whose Sunday has passed. Returns the
 * podiums, which the next week moves up.
 */
async function closeWeek(q: Exec, weekStart: string): Promise<Promotion[]> {
  const promotions = await writeFinalRanks(q, weekStart);
  await q.execute(sql`UPDATE league_weeks SET closed_at = now() WHERE week_start = ${weekStart}`);
  log.info("league week closed", { weekStart, podiums: promotions.length });
  return promotions;
}

/** Rank every group of a week on its final scores and store the ranks. */
async function writeFinalRanks(q: Exec, weekStart: string): Promise<Promotion[]> {
  const groups = await rows<{ id: string; level: Level }>(
    q,
    sql`SELECT id, level FROM league_groups WHERE week_start = ${weekStart}`,
  );
  const promotions: Promotion[] = [];
  for (const g of groups) {
    const members = await rows<{ member_key: string }>(
      q,
      sql`SELECT member_key FROM league_members WHERE group_id = ${g.id}`,
    );
    const scores = await weekScores(
      q,
      weekStart,
      members.map((m) => m.member_key),
      "final",
    );
    for (const r of rankGroup([...scores.values()])) {
      await q.execute(sql`
        UPDATE league_members SET final_rank = ${r.rank}, score = ${r.score},
          days_played = ${r.daysPlayed}, reached_at = ${r.reachedAt?.toISOString() ?? null}
        WHERE week_start = ${weekStart} AND member_key = ${r.key}`);
      if (isPodium(r)) promotions.push({ key: r.key, finishedLevel: g.level });
    }
  }
  return promotions;
}

export type RankChange = {
  key: string;
  before: { rank: number | null; score: number | null };
  after: { rank: number | null; score: number | null };
};

export type RescoreResult =
  | { ok: true; changes: RankChange[]; podiumsBefore: number; podiumsAfter: number }
  | { ok: false; reason: "not-closed" | "already-reviewed" };

class DryRun extends Error {}

/**
 * Rank a closed week again, before its review, after its rows were fixed
 * (scripts/league-rekey.ts merges a player's seats under one key). A week
 * closed while a player's seat sat under an old key scored that seat 0: the
 * runs had moved to the player's new key. Seats are not moved and the next
 * week is not rebuilt; only ranks and scores are written. A reviewed week is
 * refused: its badges are already counted. With `dryRun` it rolls back.
 */
export async function rescoreClosedWeek(
  weekStart: string,
  { dryRun = true, database = db }: { dryRun?: boolean; database?: typeof db } = {},
): Promise<RescoreResult> {
  let result: RescoreResult | undefined;
  try {
    await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`league:${weekStart}`}))`);
      const [week] = await rows<{ closed_at: string | null; reviewed_at: string | null }>(
        tx,
        sql`SELECT closed_at, reviewed_at FROM league_weeks WHERE week_start = ${weekStart} FOR UPDATE`,
      );
      if (!week?.closed_at) {
        result = { ok: false, reason: "not-closed" };
        return;
      }
      if (week.reviewed_at) {
        result = { ok: false, reason: "already-reviewed" };
        return;
      }
      const read = () =>
        rows<{ member_key: string; final_rank: number | null; score: number | null }>(
          tx,
          sql`SELECT member_key, final_rank, score FROM league_members WHERE week_start = ${weekStart}`,
        );
      const before = new Map((await read()).map((r) => [r.member_key, r]));
      // A member with no run this week keeps no rank: clear them first.
      await tx.execute(sql`
        UPDATE league_members SET final_rank = NULL, score = NULL, days_played = NULL, reached_at = NULL
        WHERE week_start = ${weekStart}`);
      await writeFinalRanks(tx, weekStart);
      const after = await read();
      const changes: RankChange[] = [];
      for (const a of after) {
        const b = before.get(a.member_key);
        if (b?.final_rank !== a.final_rank || b?.score !== a.score) {
          changes.push({
            key: a.member_key,
            before: { rank: b?.final_rank ?? null, score: b?.score ?? null },
            after: { rank: a.final_rank, score: a.score },
          });
        }
      }
      const podiums = (list: { final_rank: number | null; score: number | null }[]) =>
        list.filter((r) => isPodium({ rank: r.final_rank, score: r.score ?? 0 })).length;
      result = {
        ok: true,
        changes,
        podiumsBefore: podiums([...before.values()]),
        podiumsAfter: podiums(after),
      };
      if (dryRun) throw new DryRun();
    });
  } catch (err) {
    if (!(err instanceof DryRun)) throw err;
  }
  if (result?.ok && !dryRun) {
    log.info("league week ranked again", {
      weekStart,
      changed: result.changes.length,
      podiumsBefore: result.podiumsBefore,
      podiumsAfter: result.podiumsAfter,
    });
  }
  return result as RescoreResult;
}

async function podiumsOf(q: Exec, weekStart: string): Promise<Promotion[]> {
  const found = await rows<{ member_key: string; level: Level }>(
    q,
    sql`
    SELECT m.member_key, g.level FROM league_members m
    JOIN league_groups g ON g.id = m.group_id
    WHERE m.week_start = ${weekStart} AND m.final_rank <= 3 AND m.score > 0`,
  );
  return found.map((r) => ({ key: r.member_key, finishedLevel: r.level }));
}

/**
 * Level floors against sandbagging: for each player who finished (ran) in a
 * group in the 4 weeks before, one level below the highest such level.
 */
export async function floorsFor(q: Exec, weekStart: string): Promise<Map<string, number>> {
  const found = await rows<{ member_key: string; level: Level }>(
    q,
    sql`
    SELECT DISTINCT ON (m.member_key) m.member_key, g.level
    FROM league_members m JOIN league_groups g ON g.id = m.group_id
    WHERE m.week_start >= ${addWeeks(weekStart, -VOLUME_WEEKS)} AND m.week_start < ${weekStart}
      AND m.final_rank IS NOT NULL AND g.level NOT IN ('single', 'novice')
    ORDER BY m.member_key, g.level_rank`,
  );
  const out = new Map<string, number>();
  for (const r of found) {
    const floor = floorFrom(r.level);
    if (floor !== undefined) out.set(r.member_key, floor);
  }
  return out;
}

/**
 * The groups a week would get, written nowhere: for the manual script and
 * for replaying past weeks. Promotions come from the week before when it
 * was built and closed.
 */
export async function planWeek(weekStart: string) {
  const promotions = await podiumsOf(db, addWeeks(weekStart, -1));
  return planGroups(await candidates(db, weekStart), promotions, await floorsFor(db, weekStart));
}

export async function weekExists(weekStart: string, database: Exec = db): Promise<boolean> {
  const found = await rows<{ one: number }>(
    database,
    sql`SELECT 1 AS one FROM league_weeks WHERE week_start = ${weekStart}`,
  );
  return found.length > 0;
}

/**
 * Build a league week if it is not built yet: close last week, then cut the
 * new groups. A transaction-scoped advisory lock makes it single flight.
 * Returns whether this call built it.
 *
 * Only the settle loop (scripts/challenges.ts, its own process and pool) and
 * `league:build` call it; player reads never do (B089). With `wait: false`
 * a caller that finds another build running returns false at once instead of
 * holding a connection while it waits. `database` is the caller's own pool
 * (the settle script has one; the app's is the default).
 */
export async function ensureWeek(
  weekStart: string,
  { wait = true, database = db }: { wait?: boolean; database?: typeof db } = {},
): Promise<boolean> {
  if (weekStart < FIRST_LEAGUE_WEEK) return false;
  if (await weekExists(weekStart, database)) return false;
  return database.transaction(async (tx) => {
    const lockKey = `league:${weekStart}`;
    if (wait) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    } else {
      const [got] = await rows<{ ok: boolean }>(
        tx,
        sql`SELECT pg_try_advisory_xact_lock(hashtext(${lockKey})) AS ok`,
      );
      if (!got?.ok) return false;
    }
    const already = await rows<{ one: number }>(
      tx,
      sql`SELECT 1 AS one FROM league_weeks WHERE week_start = ${weekStart}`,
    );
    if (already.length > 0) return false;

    const prev = addWeeks(weekStart, -1);
    const [prevWeek] = await rows<{ closed_at: string | null }>(
      tx,
      sql`SELECT closed_at FROM league_weeks WHERE week_start = ${prev}`,
    );
    const promotions = !prevWeek
      ? []
      : prevWeek.closed_at
        ? await podiumsOf(tx, prev)
        : await closeWeek(tx, prev);

    const plan = planGroups(
      await candidates(tx, weekStart),
      promotions,
      await floorsFor(tx, weekStart),
    );
    const single = plan.length === 1 && plan[0].level === "single";
    await tx.execute(
      sql`INSERT INTO league_weeks (week_start, single_league) VALUES (${weekStart}, ${single})`,
    );
    for (const [position, g] of plan.entries()) {
      const [row] = await rows<{ id: string }>(
        tx,
        sql`INSERT INTO league_groups (week_start, level, level_rank, idx, position)
          VALUES (${weekStart}, ${g.level}, ${levelRank(g.level)}, ${g.idx}, ${position})
          RETURNING id`,
      );
      for (let i = 0; i < g.members.length; i += 500) {
        const chunk = g.members.slice(i, i + 500);
        await tx.execute(sql`
          INSERT INTO league_members (week_start, member_key, group_id, volume, promoted_from)
          VALUES ${sql.join(
            chunk.map(
              (m) => sql`(${weekStart}, ${m.key}, ${row.id}, ${m.volume}, ${m.promotedFrom})`,
            ),
            sql`, `,
          )}`);
      }
    }
    log.info("league week built", {
      weekStart,
      groups: plan.length,
      members: plan.reduce((a, g) => a + g.members.length, 0),
      promoted: promotions.length,
      single,
    });
    return true;
  });
}

/**
 * Counted blocks a member brought before the week, over every wallet of
 * the member's player (a wallet key counts just that wallet).
 */
export async function blocksBefore(q: Exec, weekStart: string, key: string): Promise<number> {
  const start = weekBounds(weekStart).start.toISOString();
  const [found] = await rows<{ blocks: number }>(
    q,
    sql`
    SELECT COALESCE(sum(greatest(0, r.hexes_claimed + r.hexes_reinforced - r.late_after_close)), 0)::int AS blocks
    FROM runs r
    WHERE r.user_address IN (
        SELECT w.address FROM player_wallets w WHERE w.player_id::text = ${key}
        UNION SELECT ${key})
      AND r.started_at < ${start} AND r.ended_at IS NOT NULL`,
  );
  return Number(found?.blocks ?? 0);
}

/**
 * Where an experienced player who joins mid-week sits: the lowest Monday
 * group (bronze or higher, or the single league) with room, else the
 * smallest of them; the cap is a goal, not a refusal, as for promotions.
 * Null when the week has no Monday group.
 */
async function experiencedSeat(q: Exec, weekStart: string): Promise<string | null> {
  const found = await rows<{ id: string; n: number }>(
    q,
    sql`
    SELECT g.id, count(m.member_key)::int AS n FROM league_groups g
    LEFT JOIN league_members m ON m.group_id = g.id
    WHERE g.week_start = ${weekStart} AND g.level <> 'novice'
    GROUP BY g.id, g.level_rank, g.idx
    ORDER BY g.level_rank DESC, g.idx DESC`,
  );
  const open = found.find((g) => Number(g.n) < GROUP_MAX);
  if (open) return open.id;
  if (found.length === 0) return null;
  return found.reduce((a, b) => (Number(b.n) < Number(a.n) ? b : a)).id;
}

/**
 * Seat a player who ran this week but was not placed on Monday (first run
 * ever, or back after more than 4 weeks): into the single league while it
 * has room, else the first novice group with room, else a new novice group.
 * From NOVICE_FLOOR_FROM a player with NOVICE_MAX_BLOCKS or more blocks
 * before the week is never seated in novice (`experiencedSeat`).
 * Returns the group id.
 */
export async function joinMidWeek(weekStart: string, key: string): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`league-join:${weekStart}`}))`);
    const [member] = await rows<{ group_id: string }>(
      tx,
      sql`SELECT group_id FROM league_members WHERE week_start = ${weekStart} AND member_key = ${key}`,
    );
    if (member) return member.group_id;

    if (
      noviceFloorApplies(weekStart) &&
      (await blocksBefore(tx, weekStart, key)) >= NOVICE_MAX_BLOCKS
    ) {
      const seat = await experiencedSeat(tx, weekStart);
      if (seat) {
        await tx.execute(sql`
          INSERT INTO league_members (week_start, member_key, group_id)
          VALUES (${weekStart}, ${key}, ${seat})`);
        log.info("league mid-week join, experienced", { weekStart, groupId: seat });
        return seat;
      }
    }

    const open = await rows<{ id: string }>(
      tx,
      sql`
      SELECT g.id FROM league_groups g
      LEFT JOIN league_members m ON m.group_id = g.id
      WHERE g.week_start = ${weekStart} AND g.level IN ('single', 'novice')
      GROUP BY g.id, g.level_rank, g.idx
      HAVING count(m.member_key) < ${GROUP_MAX}
      ORDER BY g.level_rank, g.idx LIMIT 1`,
    );
    let groupId = open[0]?.id;
    if (!groupId) {
      const [next] = await rows<{ idx: number; position: number }>(
        tx,
        sql`
        SELECT COALESCE(max(idx) FILTER (WHERE level = 'novice'), 0) + 1 AS idx,
          COALESCE(max(position), -1) + 1 AS position
        FROM league_groups WHERE week_start = ${weekStart}`,
      );
      const [created] = await rows<{ id: string }>(
        tx,
        sql`INSERT INTO league_groups (week_start, level, level_rank, idx, position)
          VALUES (${weekStart}, 'novice', ${levelRank("novice")}, ${next.idx}, ${next.position})
          RETURNING id`,
      );
      groupId = created.id;
    }
    await tx.execute(sql`
      INSERT INTO league_members (week_start, member_key, group_id)
      VALUES (${weekStart}, ${key}, ${groupId})`);
    log.info("league mid-week join", { weekStart, groupId });
    return groupId;
  });
}

