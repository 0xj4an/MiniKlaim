/**
 * What the league screens need from the league API (lib/league/read.ts), as
 * plain types plus the small pure helpers the home card, the league screen
 * and the Sunday result share. No I/O and no server imports: this file ships
 * to the browser.
 */

export type LeagueLevel = "diamond" | "gold" | "silver" | "bronze" | "novice" | "single";

export type LeagueGroup = {
  id: string;
  week: { start: string; endsAt: string; dryRun: boolean };
  level: LeagueLevel;
  /** 1, 2, ... when the level has several groups ("Silver 2"); null when one. */
  idx: number | null;
  of: number;
  played: number;
  /** Whether the top 3 also move up (not in diamond, not in a single league). */
  podiumMovesUp: boolean;
};

export type LeagueDuel =
  | { kind: "gap"; blocks: number; place: number; name: string }
  | { kind: "lead"; blocks: number; name: string }
  | null;

export type LeagueCardData = {
  group: LeagueGroup;
  rank: number | null;
  blocks: number;
  duel: LeagueDuel;
};

export type LeagueRow = {
  rank: number | null;
  name: string;
  blocks: number | null;
  you: boolean;
  podium: boolean;
};

export type LeagueBoard = { group: LeagueGroup; rows: LeagueRow[] };

export type LeagueResultData = {
  week: string;
  group: LeagueGroup;
  rank: number | null;
  blocks: number;
  podium: boolean;
  /** Trust and Safety reviewed the week; a podium counts for the badge only then. */
  reviewed: boolean;
  /** The podium was held at that review and does not count for the badge. */
  badgeHeld: boolean;
  next: { level: LeagueLevel; idx: number | null; promoted: boolean } | null;
};

/**
 * What the result sheet may say about the badge. A podium counts toward the
 * "League podium" badge tiers only once Trust and Safety reviewed the week
 * and did not hold it, so the sheet never promises the badge before that.
 */
export function podiumBadge(r: Pick<LeagueResultData, "podium" | "reviewed" | "badgeHeld">) {
  if (!r.podium || r.badgeHeld) return "none" as const;
  return r.reviewed ? ("counts" as const) : ("review" as const);
}

/** The level a podium moves up to; null at the top and in a single league. */
export function levelAbove(level: LeagueLevel): LeagueLevel | null {
  switch (level) {
    case "novice":
      return "bronze";
    case "bronze":
      return "silver";
    case "silver":
      return "gold";
    case "gold":
      return "diamond";
    default:
      return null;
  }
}

/** i18n key of a level's name. */
export function levelKey(level: LeagueLevel) {
  return `league.level.${level}` as const;
}

/**
 * The rows the home card shows: the player with the place above and the
 * place below. Without a place yet (no run this week), the top two and the
 * player's own "-" row.
 */
export function rowsAround(rows: LeagueRow[]): LeagueRow[] {
  const i = rows.findIndex((r) => r.you);
  if (i < 0) return rows.slice(0, 3);
  if (rows[i].rank === null) return [...rows.slice(0, 2).filter((r) => r.rank !== null), rows[i]];
  const from = Math.max(0, Math.min(i - 1, rows.length - 3));
  return rows.slice(from, from + 3);
}

/**
 * Blocks of the rival in a duel: the place above (gap) or below (lead). A
 * gap of n means the rival has n - 1 more blocks, since a tie is not a pass.
 */
export function rivalBlocks(mine: number, duel: Exclude<LeagueDuel, null>): number {
  return duel.kind === "gap" ? mine + duel.blocks - 1 : Math.max(0, mine - duel.blocks);
}

/** Share of the duel bar that is the player's, 0..1, never a bare 0 or 1. */
export function duelShare(mine: number, rival: number): number {
  const total = mine + rival;
  if (total <= 0) return 0.5;
  return Math.min(0.95, Math.max(0.05, mine / total));
}

/**
 * A dry-run week (before the first real week) is for the team only. The
 * team turns it on per phone with `localStorage["mk_league_preview"] = "1"`.
 */
export function leagueVisible(group: LeagueGroup, preview: boolean): boolean {
  return !group.week.dryRun || preview;
}

export const LEAGUE_PREVIEW_KEY = "mk_league_preview";

export function leaguePreviewOn(): boolean {
  try {
    return window.localStorage.getItem(LEAGUE_PREVIEW_KEY) === "1";
  } catch {
    return false;
  }
}

/** localStorage key that marks a week's result as seen by a wallet. */
export function resultSeenKey(address: string, week: string): string {
  return `mk_league_result_${address.toLowerCase()}_${week}`;
}

/** "15 al 21 de diciembre" / "Dec 15 to 21": the Monday to Sunday of a week. */
export function weekRange(weekStart: string, locale: string): string {
  const start = new Date(`${weekStart}T12:00:00Z`);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  const day = (d: Date) => d.getUTCDate();
  const month = (d: Date) =>
    d.toLocaleDateString(locale, { month: locale === "es" ? "long" : "short", timeZone: "UTC" });
  if (locale === "es") {
    return sameMonth
      ? `${day(start)} al ${day(end)} de ${month(end)}`
      : `${day(start)} de ${month(start)} al ${day(end)} de ${month(end)}`;
  }
  return sameMonth
    ? `${month(start)} ${day(start)} to ${day(end)}`
    : `${month(start)} ${day(start)} to ${month(end)} ${day(end)}`;
}
