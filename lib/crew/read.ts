import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  type CleanRun,
  crewWeekOf,
  holdReasons,
  isPending,
  type MemberInput,
  memberView,
  rankOf,
  weekRange,
  weekScore,
} from "@/lib/crew/rules";

async function rows<T>(query: SQL): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

const list = (ids: string[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/**
 * A clean run (planes/B016-crew.md): finished, not airborne, not over the
 * foot speed, not a declared plane run, and the phone's distance under twice
 * what the server measured. Its blocks leave out late claims after close.
 */
export const CLEAN_RUN = sql`
  r.ended_at IS NOT NULL
  AND NOT r.airborne
  AND NOT r.foot_too_fast
  AND coalesce(r.declared_mode, '') <> 'plane'
  AND r.distance_meters < 2 * greatest(r.server_distance_meters, 1)`;

export async function playerIdOf(address: string): Promise<string | null> {
  const [w] = await rows<{ player_id: string }>(
    sql`SELECT player_id::text AS player_id FROM player_wallets WHERE address = ${address.toLowerCase()} LIMIT 1`,
  );
  return w?.player_id ?? null;
}

type MemberRow = {
  player_id: string;
  recruiter: string;
  joined_at: Date;
  clicked_at: Date | null;
  name: string | null;
  device_keys: string[] | null;
};

/**
 * The phone a player was last seen on, as a list (lib/installId.ts). Owner
 * keys cannot do this: each wallet gets its own key, even on one phone.
 */
const DEVICE_KEYS = (player: SQL) => sql`(SELECT array_remove(ARRAY[q.install_hash], NULL)
  FROM players q WHERE q.id = ${player})`;

async function deviceKeysOf(playerIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (playerIds.length === 0) return out;
  const found = await rows<{ id: string; keys: string[] | null }>(sql`
    SELECT p.id::text AS id, ${DEVICE_KEYS(sql`p.id`)} AS keys
    FROM players p WHERE p.id::text IN (${list(playerIds)})`);
  for (const r of found) out.set(r.id, r.keys ?? []);
  return out;
}

/** The automatic holds of one crew (rules.holdReasons). */
function crewHolds(ms: MemberRow[], recruiterKeys: string[]): string[] {
  return holdReasons(
    ms.map((m) => ({
      joinedAt: new Date(m.joined_at),
      clickedAt: m.clicked_at ? new Date(m.clicked_at) : null,
      deviceKeys: m.device_keys ?? [],
    })),
    recruiterKeys,
  );
}

/** Every player who joined one of these crews, with a display name. */
async function membersOf(recruiters: string[] | "all"): Promise<MemberRow[]> {
  const where =
    recruiters === "all"
      ? sql`p.referred_by_player IS NOT NULL`
      : recruiters.length === 0
        ? sql`false`
        : sql`p.referred_by_player::text IN (${list(recruiters)})`;
  return rows<MemberRow>(sql`
    SELECT p.id::text AS player_id, p.referred_by_player::text AS recruiter,
      coalesce(p.referred_at, p.created_at) AS joined_at,
      p.referred_clicked_at AS clicked_at,
      (SELECT u.username FROM player_wallets w JOIN users u ON u.address = w.address
        WHERE w.player_id = p.id AND u.username IS NOT NULL
        ORDER BY w.is_primary DESC LIMIT 1) AS name,
      ${DEVICE_KEYS(sql`p.id`)} AS device_keys
    FROM players p WHERE ${where}`);
}

/** Clean runs of these players since they joined, by player. */
async function cleanRunsOf(members: MemberRow[]): Promise<Map<string, CleanRun[]>> {
  const out = new Map<string, CleanRun[]>();
  if (members.length === 0) return out;
  const found = await rows<{ player_id: string; ended_at: Date; blocks: number }>(sql`
    SELECT w.player_id::text AS player_id, r.ended_at,
      -- A guaranteed first block (B104) never counts for a crew (T&S rule 3).
      greatest(0, r.hexes_claimed - r.late_after_close
        - (SELECT count(*) FROM first_capture_grants g WHERE g.run_id = r.id))::int AS blocks
    FROM players p
    JOIN player_wallets w ON w.player_id = p.id
    JOIN runs r ON r.user_address = w.address
    WHERE p.id::text IN (${list(members.map((m) => m.player_id))})
      AND r.ended_at >= coalesce(p.referred_at, p.created_at)
      AND ${CLEAN_RUN}`);
  for (const r of found) {
    const l = out.get(r.player_id) ?? [];
    l.push({ endedAt: new Date(r.ended_at), blocks: Number(r.blocks) });
    out.set(r.player_id, l);
  }
  return out;
}

function inputs(members: MemberRow[], runs: Map<string, CleanRun[]>): MemberInput[] {
  return members.map((m) => ({
    playerId: m.player_id,
    name: m.name,
    joinedAt: new Date(m.joined_at),
    runs: runs.get(m.player_id) ?? [],
  }));
}

export type CrewFigures = {
  recruiter: string;
  members: MemberInput[];
  holds: string[];
  score: number;
};

/** Every crew with its members, runs, holds and score in `week`. */
export async function allCrews(week: string, now: Date): Promise<CrewFigures[]> {
  const members = await membersOf("all");
  const runs = await cleanRunsOf(members);
  const byCrew = new Map<string, MemberRow[]>();
  for (const m of members) {
    const l = byCrew.get(m.recruiter) ?? [];
    l.push(m);
    byCrew.set(m.recruiter, l);
  }
  const keys = await deviceKeysOf([...byCrew.keys()]);
  return [...byCrew.entries()].map(([recruiter, ms]) => {
    const ins = inputs(ms, runs);
    return {
      recruiter,
      members: ins,
      holds: crewHolds(ms, keys.get(recruiter) ?? []),
      score: weekScore(ins, week, now),
    };
  });
}

export type CrewMemberView = {
  name: string | null;
  joinedAt: string;
  counted: boolean;
  countedAt: string | null;
  memberDays: number;
  weekBlocks: number;
  lifetimeBlocks: number;
};

export type CrewView = {
  week: string;
  score: number;
  rank: number | null;
  crews: number;
  invited: number;
  counted: number;
  pending: number;
  underReview: boolean;
  members: CrewMemberView[];
};

export type MemberOfView = { recruiter: string | null; counted: boolean; memberDays: number };

/** GET /api/crew: the player's own crew (private) and the crew they joined. */
export async function crewFor(
  playerId: string,
  now: Date = new Date(),
): Promise<{ crew: CrewView | null; memberOf: MemberOfView | null }> {
  const week = crewWeekOf(now);
  const crews = await allCrews(week, now);
  const mine = crews.find((c) => c.recruiter === playerId) ?? null;
  let crew: CrewView | null = null;
  if (mine) {
    const views = mine.members
      .map((m) => memberView(m, week, now))
      .sort((a, b) => b.weekBlocks - a.weekBlocks || a.joinedAt.getTime() - b.joinedAt.getTime());
    // Held crews stay off the board, so they do not push a clean crew down.
    const scores = crews.filter((c) => c.score > 0 && c.holds.length === 0).map((c) => c.score);
    crew = {
      week,
      score: mine.score,
      rank: rankOf(mine.score, scores),
      crews: scores.length,
      invited: views.length,
      counted: views.filter((v) => v.countedAt).length,
      pending: views.filter((v) => isPending(v, now)).length,
      underReview: mine.holds.length > 0,
      members: views.map((v) => ({
        name: v.name,
        joinedAt: v.joinedAt.toISOString(),
        counted: v.countedAt !== null,
        countedAt: v.countedAt?.toISOString() ?? null,
        memberDays: v.memberDays,
        weekBlocks: v.weekBlocks,
        lifetimeBlocks: v.lifetimeBlocks,
      })),
    };
  }
  let memberOf: MemberOfView | null = null;
  for (const c of crews) {
    const m = c.members.find((x) => x.playerId === playerId);
    if (!m) continue;
    const v = memberView(m, week, now);
    const [r] = await rows<{ name: string | null }>(sql`
      SELECT u.username AS name FROM player_wallets w JOIN users u ON u.address = w.address
      WHERE w.player_id::text = ${c.recruiter} AND u.username IS NOT NULL
      ORDER BY w.is_primary DESC LIMIT 1`);
    memberOf = { recruiter: r?.name ?? null, counted: v.countedAt !== null, memberDays: v.memberDays };
    break;
  }
  return { crew, memberOf };
}

/**
 * Badges 56-63 (B019), for Onchain: counted recruits and the crew's capped
 * lifetime blocks for a recruiter, and whether the player is a counted member
 * of a crew. Only weeks Trust and Safety reviewed count: figures stop at the
 * end of the last reviewed week (none reviewed: nothing). A crew held now
 * (automatic holds) or held at any review gives nothing.
 */
export async function crewBadgeStats(
  playerId: string,
  now: Date = new Date(),
): Promise<{ countedRecruits: number; crewBlocks: number; crewMember: boolean }> {
  const [me] = await rows<{ recruiter: string | null }>(
    sql`SELECT referred_by_player::text AS recruiter FROM players WHERE id::text = ${playerId}`,
  );
  const out = { countedRecruits: 0, crewBlocks: 0, crewMember: false };
  const [last] = await rows<{ week: string | null }>(sql`
    SELECT max(week_start)::text AS week FROM crew_weeks WHERE reviewed_at IS NOT NULL`);
  if (!last?.week) return out;
  const cutoff = new Date(weekRange(last.week).end.getTime() - 1);
  const at = now < cutoff ? now : cutoff;
  const ids = [playerId, ...(me?.recruiter ? [me.recruiter] : [])];
  const members = await membersOf(ids);
  const runs = await cleanRunsOf(members);
  const keys = await deviceKeysOf(ids);
  const reviewHeld = new Set(
    (
      await rows<{ id: string }>(sql`
        SELECT DISTINCT recruiter_player::text AS id FROM crew_weekly
        WHERE held AND recruiter_player::text IN (${list(ids)})`)
    ).map((r) => r.id),
  );
  const week = crewWeekOf(at);
  const crewOf = (recruiter: string) => {
    const ms = members.filter((m) => m.recruiter === recruiter);
    const held = reviewHeld.has(recruiter) || crewHolds(ms, keys.get(recruiter) ?? []).length > 0;
    return { held, views: inputs(ms, runs).map((m) => memberView(m, week, at)) };
  };
  const own = crewOf(playerId);
  if (!own.held) {
    out.countedRecruits = own.views.filter((v) => v.countedAt).length;
    out.crewBlocks = own.views.reduce((s, v) => s + v.lifetimeBlocks, 0);
  }
  if (me?.recruiter) {
    const theirs = crewOf(me.recruiter);
    const v = theirs.views.find((x) => x.playerId === playerId);
    out.crewMember = !theirs.held && !!v?.countedAt;
  }
  return out;
}

/** GET /api/crews/leaderboard: the last reviewed week's top 10, no member data. */
export async function crewLeaderboard(): Promise<{
  week: string | null;
  crews: { rank: number; name: string | null; size: number; score: number }[];
}> {
  const [w] = await rows<{ week: string }>(sql`
    SELECT week_start::text AS week FROM crew_weeks
    WHERE reviewed_at IS NOT NULL ORDER BY week_start DESC LIMIT 1`);
  if (!w) return { week: null, crews: [] };
  const top = await rows<{ name: string | null; size: number; score: number }>(sql`
    SELECT
      (SELECT u.username FROM player_wallets pw JOIN users u ON u.address = pw.address
        WHERE pw.player_id = c.recruiter_player AND u.username IS NOT NULL
        ORDER BY pw.is_primary DESC LIMIT 1) AS name,
      c.size, c.score
    FROM crew_weekly c
    WHERE c.week_start = ${w.week}::date AND NOT c.held AND c.score > 0
    ORDER BY c.score DESC, c.recruiter_player LIMIT 10`);
  return {
    week: w.week,
    // Ties share a rank, like the live rank on /api/crew.
    crews: top.map((c) => ({
      rank: 1 + top.filter((o) => Number(o.score) > Number(c.score)).length,
      name: c.name,
      size: Number(c.size),
      score: Number(c.score),
    })),
  };
}
