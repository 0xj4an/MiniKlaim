import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { joinMidWeek, weekExists, weekScores } from "@/lib/league/buildWeek";
import {
  addWeeks,
  duel,
  FIRST_LEAGUE_WEEK,
  FIRST_REAL_WEEK,
  isDryRunWeek,
  isPodium,
  type Level,
  PODIUM,
  rankGroup,
  type RankedRow,
  weekBounds,
  weekStartOf,
} from "@/lib/league/rules";
import { createLogger } from "@/lib/logger";
import { shortAddress } from "@/lib/shortAddress";

const log = createLogger("league:read");

async function rows<T>(query: SQL): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

/** The league key of a wallet: its player id, or the wallet itself. */
export async function memberKeyFor(address: string): Promise<string> {
  const lower = address.toLowerCase();
  const [w] = await rows<{ player_id: string }>(
    sql`SELECT player_id FROM player_wallets WHERE address = ${lower}
        ORDER BY is_primary DESC LIMIT 1`,
  );
  return w?.player_id ?? lower;
}

/** Every key a wallet's history may be under: its player id and its wallets. */
async function keysForAddress(address: string): Promise<string[]> {
  const key = await memberKeyFor(address);
  const wallets = await rows<{ address: string }>(
    sql`SELECT address FROM player_wallets WHERE player_id::text = ${key}`,
  );
  return Array.from(new Set([key, address.toLowerCase(), ...wallets.map((w) => w.address)]));
}

/** Names to show for member keys: a username of any linked wallet, else a short address. */
async function namesFor(keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (keys.length === 0) return out;
  const list = sql.join(
    keys.map((k) => sql`${k}`),
    sql`, `,
  );
  const found = await rows<{ key: string; username: string | null; address: string }>(sql`
    SELECT DISTINCT ON (k.key) k.key, u.username, k.address
    FROM (
      SELECT pw.player_id::text AS key, pw.address, pw.is_primary FROM player_wallets pw
      WHERE pw.player_id::text IN (${list})
      UNION ALL
      SELECT a AS key, a AS address, true FROM unnest(ARRAY[${list}]::text[]) a WHERE a LIKE '0x%'
    ) k
    LEFT JOIN users u ON u.address = k.address
    ORDER BY k.key, (u.username IS NULL), k.is_primary DESC`);
  for (const r of found) out.set(r.key, r.username ?? shortAddress(r.address));
  return out;
}

type GroupRow = { id: string; week_start: string; level: Level; idx: number; level_count: number };

async function groupById(id: string): Promise<GroupRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [g] = await rows<GroupRow>(sql`
    SELECT g.id, g.week_start::text AS week_start, g.level, g.idx,
      (SELECT count(*)::int FROM league_groups o
        WHERE o.week_start = g.week_start AND o.level = g.level) AS level_count
    FROM league_groups g WHERE g.id = ${id}`);
  return g ?? null;
}

export type BoardRow = {
  rank: number | null;
  name: string;
  blocks: number | null;
  you: boolean;
  podium: boolean;
};

export type GroupView = {
  id: string;
  week: { start: string; endsAt: string; dryRun: boolean };
  level: Level;
  /** 1, 2, ... when the level has several groups ("Silver 2"); null when one. */
  idx: number | null;
  of: number;
  played: number;
  /** Whether the top 3 also move up (not in diamond, not in a single league). */
  podiumMovesUp: boolean;
};

async function rankedGroup(g: GroupRow, mode: "live" | "final"): Promise<RankedRow[]> {
  const members = await rows<{ member_key: string }>(
    sql`SELECT member_key FROM league_members WHERE group_id = ${g.id}`,
  );
  const scores = await weekScores(
    db,
    g.week_start,
    members.map((m) => m.member_key),
    mode,
  );
  return rankGroup([...scores.values()]);
}

function view(g: GroupRow, ranked: RankedRow[]): GroupView {
  return {
    id: g.id,
    week: {
      start: g.week_start,
      endsAt: weekBounds(g.week_start).end.toISOString(),
      dryRun: isDryRunWeek(g.week_start),
    },
    level: g.level,
    idx: g.level_count > 1 ? g.idx : null,
    of: ranked.length,
    played: ranked.filter((r) => r.rank !== null).length,
    podiumMovesUp: g.level !== "diamond" && g.level !== "single",
  };
}

/** Weeks this process has seen built: a built week never goes away. */
const builtWeeks = new Set<string>();

/**
 * Whether a week's groups are built. Reads never build it (B089): the settle
 * loop does, once, in its own process at Monday 00:00Z, so a read never waits
 * on that build or holds a connection for it. Until then reads answer
 * "building".
 */
export async function weekBuilt(weekStart: string): Promise<boolean> {
  if (builtWeeks.has(weekStart)) return true;
  if (!(await weekExists(weekStart))) return false;
  builtWeeks.add(weekStart);
  return true;
}

/**
 * Whether this week's groups are still being built (Monday, right after
 * 00:00Z). The same for every player, so the home page can ask it on the
 * server and draw the "building" line on the first paint instead of a card
 * frame that then collapses (B098 follow-up).
 */
export async function leagueBuildingNow(now = new Date()): Promise<boolean> {
  const weekStart = weekStartOf(now);
  if (weekStart < FIRST_LEAGUE_WEEK) return false;
  return !(await weekBuilt(weekStart));
}

type Membership = {
  weekStart: string;
  key: string;
  groupId: string | null;
  /** This week's groups are not built yet. */
  building: boolean;
};

/** The current week's member row of a wallet, seating it mid-week if it ran. */
async function currentMembership(address: string, now: Date): Promise<Membership> {
  const weekStart = weekStartOf(now);
  if (weekStart < FIRST_LEAGUE_WEEK) {
    return { weekStart, key: "", groupId: null, building: false };
  }
  if (!(await weekBuilt(weekStart))) return { weekStart, key: "", groupId: null, building: true };
  const key = await memberKeyFor(address);
  const [m] = await rows<{ group_id: string }>(
    sql`SELECT group_id FROM league_members WHERE week_start = ${weekStart} AND member_key = ${key}`,
  );
  if (m) return { weekStart, key, groupId: m.group_id, building: false };
  const scores = await weekScores(db, weekStart, [key], "live");
  if (!scores.get(key)?.played) return { weekStart, key, groupId: null, building: false };
  return { weekStart, key, groupId: await joinMidWeek(weekStart, key), building: false };
}

export type LeagueCard = {
  group: GroupView;
  rank: number | null;
  blocks: number;
  duel:
    | { kind: "gap"; blocks: number; place: number; name: string }
    | { kind: "lead"; blocks: number; name: string }
    | null;
};

/**
 * Seat a wallet in this week's league after it finished a run, so a first
 * run shows up on boards before the player opens the league. Never throws:
 * the run is already saved and the next league read seats it anyway.
 */
export async function seatAfterRun(address: string, now = new Date()): Promise<void> {
  try {
    await currentMembership(address, now);
  } catch (err) {
    log.warn("league seat after run failed", { error: String(err) });
  }
}

/**
 * The home card. Null when the wallet is in no league this week, "building"
 * while this week's groups are not built yet (Monday, until the settle loop
 * builds them).
 */
export async function leagueCard(
  address: string,
  now = new Date(),
): Promise<LeagueCard | "building" | null> {
  const { key, groupId, building } = await currentMembership(address, now);
  if (building) return "building";
  if (!groupId) return null;
  const g = await groupById(groupId);
  if (!g) return null;
  const ranked = await rankedGroup(g, "live");
  const me = ranked.find((r) => r.key === key);
  const d = duel(ranked, key);
  let named: LeagueCard["duel"] = null;
  if (d) {
    const otherKey =
      d.kind === "lead" ? d.overKey : (ranked.find((r) => r.rank === d.place)?.key ?? "");
    const name = (await namesFor([otherKey])).get(otherKey) ?? "";
    named =
      d.kind === "lead"
        ? { kind: "lead", blocks: d.blocks, name }
        : { kind: "gap", blocks: d.blocks, place: d.place, name };
  }
  return { group: view(g, ranked), rank: me?.rank ?? null, blocks: me?.score ?? 0, duel: named };
}

/** The board of a group, live during its week and final after. */
export async function leagueBoard(
  groupId: string,
  address: string | null,
): Promise<{ group: GroupView; rows: BoardRow[] } | null> {
  const g = await groupById(groupId);
  if (!g) return null;
  const closed = weekBounds(g.week_start).end.getTime() < Date.now();
  const ranked = await rankedGroup(g, closed ? "final" : "live");
  const names = await namesFor(ranked.map((r) => r.key));
  const you = address ? await memberKeyFor(address) : null;
  return {
    group: view(g, ranked),
    rows: ranked.map((r) => ({
      rank: r.rank,
      name: names.get(r.key) ?? "",
      blocks: r.rank === null ? null : r.score,
      you: r.key === you,
      podium: isPodium(r),
    })),
  };
}

export type LeagueResult = {
  week: string;
  group: GroupView;
  rank: number | null;
  blocks: number;
  podium: boolean;
  /**
   * Whether Trust and Safety reviewed the week: a podium counts for the
   * badge only then (and not when held). Until then the badge is pending.
   */
  reviewed: boolean;
  badgeHeld: boolean;
  /** Where the player sits the week after, once it is built. */
  next: { level: Level; idx: number | null; promoted: boolean } | null;
};

/** A closed week's result for a wallet; last week by default. */
export async function leagueResult(
  address: string,
  week: string | null,
  now = new Date(),
): Promise<LeagueResult | null> {
  const current = weekStartOf(now);
  const weekStart = week ?? addWeeks(current, -1);
  if (weekStart >= current || weekStart < FIRST_LEAGUE_WEEK) return null;
  // Building this week closes the last one: until then it has no final ranks.
  if (!(await weekBuilt(current))) return null;
  const key = await memberKeyFor(address);
  const [m] = await rows<{
    group_id: string;
    final_rank: number | null;
    score: number | null;
    badge_held: boolean;
    reviewed: boolean;
  }>(sql`
    SELECT m.group_id, m.final_rank, m.score, m.badge_held, w.reviewed_at IS NOT NULL AS reviewed
    FROM league_members m JOIN league_weeks w ON w.week_start = m.week_start
    WHERE m.week_start = ${weekStart} AND m.member_key = ${key}`);
  if (!m) return null;
  const g = await groupById(m.group_id);
  if (!g) return null;
  const ranked = await rankedGroup(g, "final");
  const [n] = await rows<GroupRow & { promoted_from: string | null }>(sql`
    SELECT g.id, g.week_start::text AS week_start, g.level, g.idx, m.promoted_from,
      (SELECT count(*)::int FROM league_groups o
        WHERE o.week_start = g.week_start AND o.level = g.level) AS level_count
    FROM league_members m JOIN league_groups g ON g.id = m.group_id
    WHERE m.week_start = ${addWeeks(weekStart, 1)} AND m.member_key = ${key}`);
  const blocks = m.score ?? 0;
  return {
    week: weekStart,
    group: view(g, ranked),
    rank: m.final_rank,
    blocks,
    podium: isPodium({ rank: m.final_rank, score: blocks }),
    reviewed: m.reviewed,
    badgeHeld: m.badge_held,
    next: n
      ? { level: n.level, idx: n.level_count > 1 ? n.idx : null, promoted: n.promoted_from !== null }
      : null,
  };
}

/** Days with a run a player needs, ever, before podiums count for badges. */
export const BADGE_MIN_RUN_DAYS = 3;

/**
 * League podiums of a player across linked wallets, for the "League podium"
 * badge tiers (ids 100-102: 1, 5, 20). Rules from Trust and Safety
 * (2026-12-22): only weeks T&S reviewed (league_weeks.reviewed_at), not a
 * podium held at that review, never a dry-run week, and none at all until
 * the player has run on 3 different days (a fresh wallet farming Novatos).
 * The podium still ranks and moves the player up either way.
 */
export async function leaguePodiums(address: string): Promise<number> {
  const keys = await keysForAddress(address);
  const wallets = keys.filter((k) => k.startsWith("0x"));
  const [days] = await rows<{ n: number }>(sql`
    SELECT count(DISTINCT (started_at AT TIME ZONE 'UTC')::date)::int AS n FROM runs
    WHERE user_address IN (${sql.join(
      wallets.map((w) => sql`${w}`),
      sql`, `,
    )})`);
  if ((days?.n ?? 0) < BADGE_MIN_RUN_DAYS) return 0;
  const [r] = await rows<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM league_members m
    JOIN league_weeks w ON w.week_start = m.week_start
    WHERE m.member_key IN (${sql.join(
      keys.map((k) => sql`${k}`),
      sql`, `,
    )})
      AND m.final_rank <= ${PODIUM} AND m.score > 0 AND NOT m.badge_held
      AND w.reviewed_at IS NOT NULL AND m.week_start >= ${FIRST_REAL_WEEK}`);
  return r?.n ?? 0;
}
