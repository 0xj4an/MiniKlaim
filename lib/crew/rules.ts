/**
 * Crew v1 rules (B016), pure. A crew is a recruiter plus the players whose
 * players.referred_by_player is them. Spec: planes/B016-crew.md (owner
 * approved v3, 2026-12-11).
 */

/** Days a member has, from joining, to become counted. */
export const COUNT_WINDOW_DAYS = 14;
/** Different days with a clean run of 1+ block a member needs to be counted. */
export const COUNT_DAYS = 3;
/** A member's crew blocks per week are capped at this. */
export const MEMBER_WEEK_CAP = 500;
/** Clean blocks a member needs in one day for the +10 "big day". */
export const BIG_DAY_BLOCKS = 10;
/** Joins in one week that put a crew under review. */
export const JOINS_HOLD = 10;

export const POINTS = {
  firstRun: 10,
  counted: 50,
  bigDay: 10,
  /** One point per this many crew blocks in the week. */
  blocksPerPoint: 10,
} as const;

/** A finished clean run of a member (already filtered and net of late blocks). */
export type CleanRun = { endedAt: Date; blocks: number };

export type MemberInput = {
  playerId: string;
  name: string | null;
  joinedAt: Date;
  /** Clean runs, any order. Runs before joinedAt are ignored. */
  runs: CleanRun[];
};

export type MemberView = {
  playerId: string;
  name: string | null;
  joinedAt: Date;
  firstRunAt: Date | null;
  countedAt: Date | null;
  memberDays: number;
  weekBlocks: number;
  lifetimeBlocks: number;
};

const DAY = 86_400_000;
const WEEK = 7 * DAY;

/** UTC day key. */
export function dayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Monday 00:00Z of the week of `at`, as YYYY-MM-DD (same weeks as the leagues). */
export function crewWeekOf(at: Date): string {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const back = (d.getUTCDay() + 6) % 7;
  return dayOf(new Date(d.getTime() - back * DAY));
}

export function weekRange(week: string): { start: Date; end: Date } {
  const start = new Date(`${week}T00:00:00Z`);
  return { start, end: new Date(start.getTime() + WEEK) };
}

/**
 * One member's figures: when they first ran clean, when they became counted
 * (the 3rd different day with a clean run of 1+ block within 14 days of
 * joining), their days, and their capped blocks in `week` and over all weeks.
 */
export function memberView(m: MemberInput, week: string, now: Date): MemberView {
  const runs = m.runs
    .filter((r) => r.endedAt >= m.joinedAt && r.endedAt <= now && r.blocks > 0)
    .sort((a, b) => a.endedAt.getTime() - b.endedAt.getTime());
  const days: string[] = [];
  let countedAt: Date | null = null;
  const deadline = m.joinedAt.getTime() + COUNT_WINDOW_DAYS * DAY;
  for (const r of runs) {
    const d = dayOf(r.endedAt);
    if (!days.includes(d)) {
      days.push(d);
      if (!countedAt && days.length === COUNT_DAYS && r.endedAt.getTime() <= deadline) {
        countedAt = r.endedAt;
      }
    }
  }
  const perWeek = new Map<string, number>();
  for (const r of runs) {
    const w = crewWeekOf(r.endedAt);
    perWeek.set(w, (perWeek.get(w) ?? 0) + r.blocks);
  }
  let lifetime = 0;
  for (const b of perWeek.values()) lifetime += Math.min(MEMBER_WEEK_CAP, b);
  return {
    playerId: m.playerId,
    name: m.name,
    joinedAt: m.joinedAt,
    firstRunAt: runs[0]?.endedAt ?? null,
    countedAt,
    memberDays: days.length,
    weekBlocks: Math.min(MEMBER_WEEK_CAP, perWeek.get(week) ?? 0),
    lifetimeBlocks: lifetime,
  };
}

/** A crew's score in one week. The recruiter's own blocks are never an input. */
export function weekScore(members: MemberInput[], week: string, now: Date): number {
  const { start, end } = weekRange(week);
  const inWeek = (at: Date | null) => at !== null && at >= start && at < end;
  let score = 0;
  let blocks = 0;
  for (const m of members) {
    const v = memberView(m, week, now);
    if (inWeek(v.firstRunAt)) score += POINTS.firstRun;
    if (inWeek(v.countedAt)) score += POINTS.counted;
    const perDay = new Map<string, number>();
    for (const r of m.runs) {
      if (r.endedAt < m.joinedAt || r.endedAt > now || !inWeek(r.endedAt)) continue;
      const d = dayOf(r.endedAt);
      perDay.set(d, (perDay.get(d) ?? 0) + r.blocks);
    }
    for (const b of perDay.values()) if (b >= BIG_DAY_BLOCKS) score += POINTS.bigDay;
    blocks += v.weekBlocks;
  }
  return score + Math.floor(blocks / POINTS.blocksPerPoint);
}

/** Members who joined within the last 14 days and are not counted yet. */
export function isPending(v: MemberView, now: Date): boolean {
  return !v.countedAt && now.getTime() - v.joinedAt.getTime() <= COUNT_WINDOW_DAYS * DAY;
}

export type HoldInput = {
  joinedAt: Date;
  clickedAt: Date | null;
  /** Install id hashes of the member's phone (lib/installId.ts). */
  deviceKeys?: string[];
};

/**
 * v1 cheap holds. Reasons stay server-side; players only see "under review".
 * - many-joins: 10+ members joined in one week (hold, never reject: a creator
 *   post can bring a real spike).
 * - no-click: a member joined without a click time, or before it.
 * - same-device: a member's phone (install id) is the recruiter's or another
 *   member's: alt wallets on one phone.
 */
export function holdReasons(members: HoldInput[], recruiterKeys: string[] = []): string[] {
  const out: string[] = [];
  const perWeek = new Map<string, number>();
  for (const m of members) {
    const w = crewWeekOf(m.joinedAt);
    perWeek.set(w, (perWeek.get(w) ?? 0) + 1);
  }
  if ([...perWeek.values()].some((n) => n >= JOINS_HOLD)) out.push("many-joins");
  if (members.some((m) => !m.clickedAt || m.joinedAt < m.clickedAt)) out.push("no-click");
  const seen = new Set(recruiterKeys);
  let shared = false;
  for (const m of members) {
    const keys = new Set(m.deviceKeys ?? []);
    for (const k of keys) if (seen.has(k)) shared = true;
    for (const k of keys) seen.add(k);
  }
  if (shared) out.push("same-device");
  return out;
}

/** Rank of `score` among `scores` (1 = best); null for 0. Ties share a rank. */
export function rankOf(score: number, scores: number[]): number | null {
  if (score <= 0) return null;
  return 1 + scores.filter((s) => s > score).length;
}
