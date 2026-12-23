import { BADGE_IDS } from "@/lib/onchain/badges";

export type BadgeStats = {
  totalRuns: number;
  hexesOwned: number;
  bestRunHexes: number;
  bestRunDistance: number;
  lifetimeDistance: number;
  cityCount: number;
  conquests: number;
  // Conquests without those taken from a player running at the same time
  // (B055, lib/fairConquestsRule.ts). Read only by the conquest badges that
  // the companion rule gates.
  fairConquests: number;
  countryCount: number;
  streak: number;
  /**
   * Most days, in any one Monday-to-Sunday week, on which the player finished
   * a run of at least REGULAR_RUN_HEXES blocks (badge 66, Regular).
   */
  bestWeekBigRunDays: number;
  /**
   * Best run in blocks and in metres among runs that went through today's
   * speed ceilings (lib/onchain/checkedRuns.ts, B024). The vehicle-range
   * ladders read these: Road trip to Crossing (74-77), Storm, Hurricane,
   * Typhoon and Cataclysm (89, 90, 92, 93).
   */
  bestCheckedRunHexes: number;
  bestCheckedRunDistance: number;
  /**
   * Top-3 finishes in reviewed league weeks, across linked wallets
   * (leaguePodiums in lib/league/read.ts): badges 100-102.
   */
  leaguePodiums: number;
  /**
   * Free weekly track weeks completed and reviewed by Trust and Safety, once
   * per week across linked wallets (lib/freeTrack/store.ts): badges 95-99.
   */
  freeWeeksCompleted: number;
  /**
   * Crew (B016/B019, lib/crew via lib/onchain/crewBadges.ts): invited
   * friends counted, the crew's clean blocks, and 1 for a counted member.
   * Zero while the crew badges are closed (crewBadgeGate.ts).
   */
  countedRecruits: number;
  crewBlocks: number;
  crewMember: number;
  /**
   * Season 1 (B105, lib/onchain/seasonBadges.ts): reviewed seasons closed in
   * the top 10 of the player's city, and city duels won with 2+ days played.
   * Zero until the season closes and T&S reviews it: badges 103 and 104.
   */
  seasonTop10: number;
  cityDuelWins: number;
};

type Metric = keyof BadgeStats;

/** Blocks a run needs to count as a day for Regular (66). */
export const REGULAR_RUN_HEXES = 10;

/**
 * Most distinct days that fall in one Monday-to-Sunday week. Takes local
 * calendar days, yyyy-mm-dd, already bucketed in the zone each run was
 * played in (the same days the streak uses); duplicates are ignored.
 */
export function bestWeekDays(days: readonly string[]): number {
  const perWeek = new Map<string, Set<string>>();
  for (const day of days) {
    const t = Date.parse(`${day}T00:00:00Z`);
    if (Number.isNaN(t)) continue;
    // getUTCDay: 0 Sunday ... 6 Saturday. Monday of the same week:
    const offset = (new Date(t).getUTCDay() + 6) % 7;
    const monday = new Date(t - offset * 86_400_000).toISOString().slice(0, 10);
    let set = perWeek.get(monday);
    if (!set) perWeek.set(monday, (set = new Set()));
    set.add(day);
  }
  let best = 0;
  for (const set of perWeek.values()) best = Math.max(best, set.size);
  return best;
}

/**
 * Every stat-based badge: the figure it reads and the value it needs. One
 * table serves both eligibility and the progress shown on the challenge card,
 * so the two can never disagree. Order is the claim order.
 */
export const BADGE_RULES: ReadonlyArray<
  readonly [keyof typeof BADGE_IDS, Metric, number]
> = [
  ["firstSteps", "totalRuns", 1],
  ["iron", "totalRuns", 50],
  ["veteran", "totalRuns", 100],
  ["relentless", "totalRuns", 250],
  ["firstBlock", "hexesOwned", 1],
  ["fiveBlocks", "hexesOwned", 5],
  ["mayor", "hexesOwned", 20],
  ["hundred", "hexesOwned", 100],
  ["baron", "hexesOwned", 250],
  ["duke", "hexesOwned", 500],
  ["kingdom", "hexesOwned", 1000],
  ["bigRun", "bestRunHexes", 5],
  ["marathon", "bestRunDistance", 10000],
  ["halfMarathon", "bestRunDistance", 21000],
  ["fullMarathon", "bestRunDistance", 42000],
  ["pacer", "lifetimeDistance", 50000],
  ["roadrunner", "lifetimeDistance", 100000],
  ["ultra", "lifetimeDistance", 500000],
  ["firstCity", "cityCount", 1],
  ["explorer", "cityCount", 3],
  ["wanderer", "cityCount", 10],
  ["pioneer", "cityCount", 25],
  ["firstBlood", "conquests", 1],
  ["raider", "conquests", 25],
  ["warlord", "conquests", 100],
  ["firstCountry", "countryCount", 1],
  ["borderCrosser", "countryCount", 2],
  ["globetrotter", "countryCount", 5],
  ["worldCitizen", "countryCount", 10],
  ["continental", "countryCount", 25],
  ["planetary", "countryCount", 50],
  ["hemispheric", "countryCount", 100],
  ["worldwide", "countryCount", 195],
  ["empire", "hexesOwned", 2500],
  ["dominion", "hexesOwned", 10000],
  ["ironLegs", "lifetimeDistance", 1_000_000],
  ["earthstrider", "lifetimeDistance", 5_000_000],
  ["equator", "lifetimeDistance", 40_000_000],
  ["machine", "totalRuns", 500],
  ["legend", "totalRuns", 1000],
  ["cartographer", "cityCount", 50],
  ["atlas", "cityCount", 100],
  ["voyager", "cityCount", 250],
  ["odyssey", "cityCount", 500],
  ["worldwalker", "cityCount", 1000],
  ["conqueror", "conquests", 500],
  ["overlord", "conquests", 1000],
  ["threeDays", "streak", 3],
  ["oneWeek", "streak", 7],
  ["twoWeeks", "streak", 14],
  ["oneMonth", "streak", 30],
  ["twoMonths", "streak", 60],
  ["threeMonths", "streak", 90],
  ["sixMonths", "streak", 180],
  ["oneYear", "streak", 365],
  // B048 and B051 (2026-12-21).
  ["tenRuns", "totalRuns", 10],
  ["twentyFiveRuns", "totalRuns", 25],
  ["regular", "bestWeekBigRunDays", 4],
  ["neighborhood", "hexesOwned", 50],
  ["sovereign", "hexesOwned", 25_000],
  ["titan", "hexesOwned", 50_000],
  ["colossus", "hexesOwned", 100_000],
  ["behemoth", "hexesOwned", 250_000],
  ["leviathan", "hexesOwned", 500_000],
  ["mythic", "hexesOwned", 1_000_000],
  ["skirmish", "conquests", 10],
  ["sweep", "bestRunHexes", 25],
  ["landslide", "bestRunHexes", 100],
  ["downpour", "bestRunHexes", 250],
  ["blitz", "bestRunHexes", 500],
  ["stroll", "bestRunDistance", 2_000],
  ["fiveK", "bestRunDistance", 5_000],
  ["warmUp", "lifetimeDistance", 10_000],
  ["trekker", "lifetimeDistance", 250_000],
  ["roamer", "cityCount", 5],
  // B051 vehicle range, after B024 (2026-12-22): read checked runs only.
  ["storm", "bestCheckedRunHexes", 1_000],
  ["hurricane", "bestCheckedRunHexes", 2_500],
  ["typhoon", "bestCheckedRunHexes", 5_000],
  ["cataclysm", "bestCheckedRunHexes", 10_000],
  ["roadTrip", "bestCheckedRunDistance", 100_000],
  ["journey", "bestCheckedRunDistance", 250_000],
  ["expedition", "bestCheckedRunDistance", 500_000],
  ["crossing", "bestCheckedRunDistance", 1_000_000],
  // B051 conquest top tiers, after B055 (2026-12-22): conquests taken from a
  // player running alongside do not count (lib/fairConquestsRule.ts).
  ["tyrant", "fairConquests", 2_500],
  ["scourge", "fairConquests", 5_000],
  ["unstoppable", "fairConquests", 10_000],
  // B066 weekly leagues: 1, 5 and 20 podiums.
  ["leaguePodium", "leaguePodiums", 1],
  ["leaguePodium5", "leaguePodiums", 5],
  ["leaguePodium20", "leaguePodiums", 20],
  // B060 free weekly track: weeks completed.
  ["challenger", "freeWeeksCompleted", 1],
  ["contender", "freeWeeksCompleted", 4],
  ["champion", "freeWeeksCompleted", 12],
  ["hallOfFame", "freeWeeksCompleted", 26],
  ["immortal", "freeWeeksCompleted", 52],
  // B019 crew: friends counted 1/3/10/25, crew blocks 500/2k/10k, member.
  ["recruiter", "countedRecruits", 1],
  ["captain", "countedRecruits", 3],
  ["commander", "countedRecruits", 10],
  ["general", "countedRecruits", 25],
  ["squad", "crewBlocks", 500],
  ["company", "crewBlocks", 2_000],
  ["legion", "crewBlocks", 10_000],
  ["recruit", "crewMember", 1],
  // B105 Season 1: city top 10, city duel winner.
  ["seasonTop10", "seasonTop10", 1],
  ["cityDuelWinner", "cityDuelWins", 1],
];

/** Badge IDs these stats qualify for. */
export function eligibleFromStats(stats: BadgeStats): bigint[] {
  return BADGE_RULES.filter(([, m, need]) => stats[m] >= need).map(
    ([b]) => BADGE_IDS[b],
  );
}

export type BadgeProgress = {
  id: number;
  have: number;
  need: number;
  metric: Metric;
};

/**
 * Progress toward the given badges. Badges with no stat rule are left out.
 * `have` is capped at `need`; distances are in meters.
 */
export function badgeProgress(
  stats: BadgeStats,
  ids: number[],
): BadgeProgress[] {
  const out: BadgeProgress[] = [];
  for (const id of ids) {
    const rule = BADGE_RULES.find(([b]) => Number(BADGE_IDS[b]) === id);
    if (!rule) continue;
    const [, metric, need] = rule;
    out.push({ id, have: Math.min(stats[metric], need), need, metric });
  }
  return out;
}

