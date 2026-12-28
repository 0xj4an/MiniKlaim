/**
 * Pure rules for the weekly leagues (B066, approved by the owner 2026-12-21;
 * spec in the team plan "B066 weekly leagues"). No I/O: lib/league/buildWeek.ts
 * and lib/league/read.ts do the database work around them.
 *
 * A week runs Monday 00:00Z to Sunday 23:59:59Z, the same week as the paid
 * challenge. Every Monday the players who ran in the last 4 weeks are ranked
 * by blocks and cut into groups of about 30, named by level from the top.
 * Last week's top 3 always land at least one level higher.
 */

export const LEVELS = ["diamond", "gold", "silver", "bronze", "novice"] as const;
export type Level = (typeof LEVELS)[number] | "single";

/** Group size aimed for, and the bounds the Monday cut keeps. */
export const GROUP_TARGET = 30;
export const GROUP_MIN = 20;
export const GROUP_MAX = 40;
/** Under this many players the week is one single league with no levels. */
export const SINGLE_LEAGUE_BELOW = 40;
/** Weeks of play that place a player on Monday. */
export const VOLUME_WEEKS = 4;
/** Places that win the badge and the guaranteed move up. */
export const PODIUM = 3;
/**
 * The first week shown to players; earlier weeks are the team's dry run.
 * Opened early by the owner on 2026-12-22 (was 2027-01-04, with a dry run
 * from 2026-12-28): the week of 2026-12-21 is the first, built on its first
 * read mid-week, and there is no dry run.
 */
export const FIRST_REAL_WEEK = "2026-12-21";
/** The first week built at all. No league exists before it. */
export const FIRST_LEAGUE_WEEK = "2026-12-21";
/**
 * Novice is for new players (T&S 2026-12-28): a player with this many
 * counted blocks before the week, over all their linked wallets, is seated
 * at bronze or higher when they join mid-week, never in novice. A returning
 * veteran with no play in the last 4 weeks used to land in novice and take
 * its podium (12-21: 4,000+ blocks, 2nd and 1st in novice groups).
 */
export const NOVICE_MAX_BLOCKS = 500;
/** The first week that rule seats; earlier weeks keep their seats. */
export const NOVICE_FLOOR_FROM = "2027-01-04";

/** Whether a mid-week join in this week follows the novice rule. */
export function noviceFloorApplies(weekStart: string): boolean {
  return weekStart >= NOVICE_FLOOR_FROM;
}

const DAY_MS = 86_400_000;

export function levelRank(level: Level): number {
  return level === "single" ? 0 : LEVELS.indexOf(level);
}

/** Monday 00:00Z of the week holding `at`, as YYYY-MM-DD. */
export function weekStartOf(at: Date): string {
  const day = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  const dow = (new Date(day).getUTCDay() + 6) % 7; // Monday 0
  return new Date(day - dow * DAY_MS).toISOString().slice(0, 10);
}

export function weekBounds(weekStart: string): { start: Date; end: Date } {
  const start = new Date(`${weekStart}T00:00:00.000Z`);
  // Sunday 23:59:59.999Z: a block at the last instant still counts.
  return { start, end: new Date(start.getTime() + 7 * DAY_MS - 1) };
}

export function addWeeks(weekStart: string, n: number): string {
  return new Date(new Date(`${weekStart}T00:00:00.000Z`).getTime() + n * 7 * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function isDryRunWeek(weekStart: string): boolean {
  return weekStart < FIRST_REAL_WEEK;
}

/**
 * Levels of the Monday groups, top first. One diamond group; the rest split
 * into gold, silver and bronze, the higher level taking the remainder, so a
 * small week still reads diamond, gold, silver before bronze appears.
 */
export function levelsFor(groupCount: number): Level[] {
  if (groupCount <= 0) return [];
  const rest = groupCount - 1;
  const base = Math.floor(rest / 3);
  const extra = rest % 3;
  const counts = [base + (extra > 0 ? 1 : 0), base + (extra > 1 ? 1 : 0), base];
  const out: Level[] = ["diamond"];
  (["gold", "silver", "bronze"] as const).forEach((l, i) => {
    for (let k = 0; k < counts[i]; k++) out.push(l);
  });
  return out;
}

/** Split n players into `groups` sizes as even as possible, larger first. */
export function evenSizes(n: number, groups: number): number[] {
  const base = Math.floor(n / groups);
  const extra = n % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0));
}

export type Candidate = { key: string; volume: number };

/** Last week's podium: the level a top-3 player finished in. */
export type Promotion = { key: string; finishedLevel: Level };

export type PlannedGroup = {
  level: Level;
  idx: number;
  members: { key: string; volume: number; promotedFrom: Level | null }[];
};

/**
 * The lowest level rank a player may sit at, from the highest level they
 * finished in over the last 4 weeks: one level below it. A single league
 * sets no floor (everyone was in it), nor does novice (nothing is below).
 */
export function floorFrom(bestFinished: Level): number | undefined {
  if (bestFinished === "single" || bestFinished === "novice") return undefined;
  return levelRank(bestFinished) + 1;
}

/** The level a podium must reach next week: one up, diamond stays diamond. */
export function promotionTarget(finished: Level): number {
  if (finished === "single") return 0;
  return Math.max(0, levelRank(finished) - 1);
}

function byVolume(a: Candidate, b: Candidate): number {
  return b.volume - a.volume || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/**
 * The Monday cut, in the order the plan sets:
 * 1. rank everyone by volume and cut groups of about 30 from the top,
 *    named diamond, gold, silver, bronze;
 * 2. last week's top 3 land at least one level above where they finished
 *    (a group that takes them may grow to 40); a higher natural place is kept;
 * 3. a diamond podium stays in diamond;
 * 4. under 40 players there is one single league;
 * 5. nobody is moved down for a podium week;
 * 6. no sandbagging (T&S 2026-12-22): a player sits no lower than one level
 *    below the highest level they finished in during the last 4 weeks
 *    (`floors`: key to the level rank they may sit at, at most).
 */
export function planGroups(
  candidates: Candidate[],
  promotions: Promotion[],
  floors: Map<string, number> = new Map(),
): PlannedGroup[] {
  const ranked = [...candidates].sort(byVolume);
  if (ranked.length === 0) return [];
  if (ranked.length < SINGLE_LEAGUE_BELOW) {
    return [
      {
        level: "single",
        idx: 1,
        members: ranked.map((c) => ({ key: c.key, volume: c.volume, promotedFrom: null })),
      },
    ];
  }

  const groupCount = Math.max(2, Math.round(ranked.length / GROUP_TARGET));
  const levels = levelsFor(groupCount);

  // Where volume alone would put each player.
  const naturalSizes = evenSizes(ranked.length, groupCount);
  const naturalLevel = new Map<string, number>();
  let at = 0;
  naturalSizes.forEach((size, g) => {
    for (let i = 0; i < size; i++) naturalLevel.set(ranked[at++].key, levelRank(levels[g]));
  });

  const finished = new Map(promotions.map((p) => [p.key, p.finishedLevel]));
  const movers: { c: Candidate; target: number; from: Level | null }[] = [];
  const stay: Candidate[] = [];
  for (const c of ranked) {
    const from = finished.get(c.key) ?? null;
    const floor = floors.get(c.key);
    if (from === null && floor === undefined) {
      stay.push(c);
      continue;
    }
    const target = Math.min(
      from === null ? Infinity : promotionTarget(from),
      floor ?? Infinity,
    );
    if ((naturalLevel.get(c.key) ?? Infinity) <= target) stay.push(c);
    else movers.push({ c, target, from });
  }

  // Cut the rest into the same number of groups, then seat the movers.
  const groups: PlannedGroup[] = [];
  const idxInLevel = new Map<Level, number>();
  at = 0;
  evenSizes(stay.length, groupCount).forEach((size, g) => {
    const level = levels[g];
    const idx = (idxInLevel.get(level) ?? 0) + 1;
    idxInLevel.set(level, idx);
    groups.push({
      level,
      idx,
      members: stay.slice(at, at + size).map((c) => ({
        key: c.key,
        volume: c.volume,
        promotedFrom: null,
      })),
    });
    at += size;
  });

  for (const m of movers) {
    // The lowest group at or above the target level with room, else the
    // smallest group at or above it (the cap is a goal, not a refusal).
    let seat: PlannedGroup | undefined;
    for (let g = groups.length - 1; g >= 0; g--) {
      if (levelRank(groups[g].level) > m.target) continue;
      if (groups[g].members.length < GROUP_MAX) {
        seat = groups[g];
        break;
      }
    }
    if (!seat) {
      const eligible = groups.filter((g) => levelRank(g.level) <= m.target);
      seat = eligible.reduce((a, b) => (b.members.length < a.members.length ? b : a));
    }
    seat.members.push({ key: m.c.key, volume: m.c.volume, promotedFrom: m.from });
  }
  return groups;
}

export type ScoreRow = {
  key: string;
  /** Blocks this week; 0 for a member who ran and captured nothing. */
  score: number;
  daysPlayed: number;
  /** When the final score was reached; null with no blocks. */
  reachedAt: Date | null;
  /** Whether the member ran at all this week. */
  played: boolean;
};

export type RankedRow = ScoreRow & { rank: number | null };

/**
 * Rank a group: members who ran this week first, by blocks, then days
 * played, then who got there first; members with no run have no rank and
 * sit below.
 */
export function rankGroup(rows: ScoreRow[]): RankedRow[] {
  const played = rows.filter((r) => r.played);
  const idle = rows.filter((r) => !r.played);
  played.sort(
    (a, b) =>
      b.score - a.score ||
      b.daysPlayed - a.daysPlayed ||
      (a.reachedAt?.getTime() ?? Infinity) - (b.reachedAt?.getTime() ?? Infinity) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  idle.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return [
    ...played.map((r, i) => ({ ...r, rank: i + 1 })),
    ...idle.map((r) => ({ ...r, rank: null })),
  ];
}

/** Whether a final row wins the badge and the move up. */
export function isPodium(row: { rank: number | null; score: number }): boolean {
  return row.rank !== null && row.rank <= PODIUM && row.score > 0;
}

/**
 * What the card says next to the rank. Behind someone: the blocks needed to
 * pass the player right above (a tie is not a pass, ties break on days
 * played). First: the lead over the player below.
 */
export function duel(
  ranked: RankedRow[],
  key: string,
): { kind: "gap"; blocks: number; place: number } | { kind: "lead"; blocks: number; overKey: string } | null {
  const i = ranked.findIndex((r) => r.key === key);
  if (i < 0) return null;
  const me = ranked[i];
  if (me.rank === null) return null;
  if (me.rank === 1) {
    const next = ranked[1];
    if (!next || next.rank === null) return null;
    return { kind: "lead", blocks: me.score - next.score, overKey: next.key };
  }
  const above = ranked[i - 1];
  return { kind: "gap", blocks: above.score - me.score + 1, place: above.rank as number };
}
