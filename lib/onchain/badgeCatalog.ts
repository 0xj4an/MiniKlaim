import { badgeCopy } from "@/lib/onchain/badgeArt";
import { BADGE_IDS } from "@/lib/onchain/badges";
import {
  BADGE_RULES,
  type BadgeStats as RuleStats,
} from "@/lib/onchain/badgeRules";
import { LEAGUE_PUBLIC_FROM } from "@/lib/league/publicGate";
import { FREE_TRACK_FROM } from "@/lib/freeTrack/rules";
import { CREW_PUBLIC_FROM } from "@/lib/crew/publicGate";
import { crewBadgesLive } from "@/lib/onchain/crewBadgeGate";
import { SEASON_PUBLIC_FROM } from "@/lib/season/publicGate";

// Stats needed to evaluate which badges a player has unlocked. Both the owner
// view (/me, UserStats) and the public profile (/p, PublicProfile) satisfy it.
export type BadgeStats = {
  hexesOwned: number;
  totalRuns: number;
  bestRunHexes: number;
  bestRunDistanceMeters: number;
  streak: number;
  /** Longest streak ever; streak badges use it when present. */
  bestStreak?: number;
  lifetimeDistanceMeters: number;
  cityCount: number;
  conquests: number;
  /**
   * Conquests without companion captures (B055), read by the gated conquest
   * badges. Absent, those badges show locked.
   */
  fairConquests?: number;
  countryCount: number;
  /**
   * Most days with a 10+ block run in one Mon-Sun week (Regular, 66). The
   * profile stats do not carry it yet; until they do, Regular shows locked
   * here even for a player who qualifies (the claim reads it server-side).
   */
  bestWeekBigRunDays?: number;
  /** Best checked run (B024), blocks and metres: badges 74-77, 89, 90, 92, 93. */
  bestCheckedRunHexes?: number;
  bestCheckedRunDistanceMeters?: number;
  /** Top-3 league finishes in reviewed weeks (B066): badges 100-102. */
  leaguePodiums?: number;
  /** Free weekly track weeks completed and reviewed (B060): badges 95-99. */
  freeWeeksCompleted?: number;
  /** Crew (B019): badges 56-63. Absent or 0 while they are closed. */
  countedRecruits?: number;
  crewBlocks?: number;
  crewMember?: number;
  /** Season 1 (B105): badges 103-104. Absent or 0 until the season is reviewed. */
  seasonTop10?: number;
  cityDuelWins?: number;
};

export type EvaluatedBadge = {
  onchainId: number;
  name: string;
  description: string;
  unlocked: boolean;
};

// Display groups, each a ladder from easiest to hardest. Ids up to 55 are
// contiguous per group (see lib/onchain/badges.ts); later ids slot into the
// ladder they belong to.
const LEAGUE_BADGE_IDS = [100, 101, 102];
const SEASON_BADGE_IDS = [103, 104];
const FREE_WEEK_BADGE_IDS = [95, 96, 97, 98, 99];
const RECRUITER_BADGE_IDS = [56, 57, 58, 59];
const CREW_BADGE_IDS = [63, 60, 61, 62];

export type BadgeGroup = { en: string; es: string; ids: number[] };

export const BADGE_GROUPS: BadgeGroup[] = [
  {
    en: "Territory",
    es: "Territorio",
    ids: [1, 2, 3, 84, 4, 5, 6, 7, 8, 9, 67, 69, 70, 71, 72, 73],
  },
  { en: "Runs", es: "Rutas", ids: [10, 64, 65, 11, 12, 13, 14, 15] },
  // One ladder per metric, not per way of moving: every mode is a full way to
  // play (owner). 5 to 10,000 blocks, and 2 km to 1,000 km (Design 2026-12-22).
  {
    en: "Blocks in one run",
    es: "Cuadras en una ruta",
    ids: [16, 81, 82, 91, 83, 89, 90, 92, 93],
  },
  {
    en: "Distance in one run",
    es: "Distancia en una ruta",
    ids: [94, 87, 17, 18, 19, 74, 75, 76, 77],
  },
  { en: "Distance", es: "Distancia", ids: [88, 20, 21, 78, 22, 23, 24, 25] },
  { en: "Streaks", es: "Rachas", ids: [26, 66, 27, 28, 29, 30, 31, 32, 33] },
  {
    en: "Cities",
    es: "Ciudades",
    ids: [34, 35, 86, 36, 37, 38, 39, 40, 41, 42],
  },
  { en: "Conquest", es: "Conquista", ids: [43, 85, 44, 45, 46, 47, 68, 79, 80] },
  { en: "Countries", es: "Países", ids: [48, 49, 50, 51, 52, 53, 54, 55] },
  // Finishing the week's missions, its own ladder: not mixed with the league
  // podiums, which reward placing (Design 2026-12-22).
  { en: "Weekly challenges", es: "Retos semanales", ids: FREE_WEEK_BADGE_IDS },
  { en: "Leagues", es: "Ligas", ids: LEAGUE_BADGE_IDS },
  // Crew: friends counted, and the crew's blocks (member first). Two metrics,
  // two ladders.
  { en: "Recruiter", es: "Reclutador", ids: RECRUITER_BADGE_IDS },
  { en: "Crew", es: "Crew", ids: CREW_BADGE_IDS },
  // Season 1 "Conquista" (B105): hidden until the season opens.
  { en: "Season", es: "Temporada", ids: SEASON_BADGE_IDS },
];

/**
 * The groups to show now. Leagues stays hidden until the leagues open to
 * everyone (LEAGUE_PUBLIC_FROM, 2026-12-21), like the league card, and the
 * weekly challenges ladder until the first free week (FREE_TRACK_FROM,
 * 2026-12-21).
 */
export function badgeGroups(now: Date = new Date()): BadgeGroup[] {
  const t = now.getTime();
  return BADGE_GROUPS.filter(
    (g) =>
      (g.ids !== LEAGUE_BADGE_IDS || t >= LEAGUE_PUBLIC_FROM.getTime()) &&
      (g.ids !== FREE_WEEK_BADGE_IDS || t >= FREE_TRACK_FROM.getTime()) &&
      (g.ids !== SEASON_BADGE_IDS || t >= SEASON_PUBLIC_FROM.getTime()) &&
      ((g.ids !== RECRUITER_BADGE_IDS && g.ids !== CREW_BADGE_IDS) ||
        (crewBadgesLive(now) && t >= CREW_PUBLIC_FROM.getTime())),
  );
}

const RULE_BY_ID = new Map(
  BADGE_RULES.map(([key, metric, need]) => [
    Number(BADGE_IDS[key]),
    { metric, need },
  ]),
);

/**
 * Evaluate every catalog badge (id + localized copy + unlocked) for the given
 * stats, in display order. Thresholds come from BADGE_RULES, the same table
 * the claim uses, so the profile and the claim cannot disagree.
 */
export function evaluateBadges(
  s: BadgeStats,
  locale: "en" | "es",
  now: Date = new Date(),
): EvaluatedBadge[] {
  const stats: RuleStats = {
    totalRuns: s.totalRuns,
    hexesOwned: s.hexesOwned,
    bestRunHexes: s.bestRunHexes,
    bestRunDistance: s.bestRunDistanceMeters,
    lifetimeDistance: s.lifetimeDistanceMeters,
    cityCount: s.cityCount,
    conquests: s.conquests,
    fairConquests: s.fairConquests ?? 0,
    countryCount: s.countryCount,
    streak: s.bestStreak ?? s.streak,
    bestWeekBigRunDays: s.bestWeekBigRunDays ?? 0,
    bestCheckedRunHexes: s.bestCheckedRunHexes ?? 0,
    bestCheckedRunDistance: s.bestCheckedRunDistanceMeters ?? 0,
    leaguePodiums: s.leaguePodiums ?? 0,
    freeWeeksCompleted: s.freeWeeksCompleted ?? 0,
    countedRecruits: s.countedRecruits ?? 0,
    crewBlocks: s.crewBlocks ?? 0,
    crewMember: s.crewMember ?? 0,
    seasonTop10: s.seasonTop10 ?? 0,
    cityDuelWins: s.cityDuelWins ?? 0,
  };
  return badgeGroups(now).flatMap((g) => g.ids).map((onchainId) => {
    const rule = RULE_BY_ID.get(onchainId);
    const unlocked = rule ? stats[rule.metric] >= rule.need : false;
    const c = badgeCopy(onchainId, locale);
    return { onchainId, name: c.name, description: c.description, unlocked };
  });
}
