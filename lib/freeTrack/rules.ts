import { parseMissions } from "@/lib/challenges/missions";

/**
 * B060 free weekly track: finishing a week's challenge missions counts that
 * week for free, paid or not. Counting starts with the first free week. It
 * was to be w54 (Mon 2027-01-11 00:00Z); the owner opened it at once on
 * 2026-12-22 ("solo prende todo ya"), so w51 (opens Mon 2026-12-21 00:00Z) is
 * the first. Earlier weeks are never back-filled
 * (planes/B060-free-weekly.md section 6).
 */
export const FREE_TRACK_FROM = new Date("2026-12-21T00:00:00Z");

/**
 * How long after a challenge closes its completions are built. Runs that
 * ended before the close can still be uploading; the build waits for them.
 */
export const FREE_TRACK_BUILD_GRACE_MS = 15 * 60 * 1000;

/**
 * Wait before the next build try after `failures` failed ones in a row:
 * 1 minute, doubling, at most 1 hour. The settle loop runs every 30 seconds,
 * and a build reads every runner of the week, so a failing build must not
 * repeat at that pace (Reviewer, #599).
 */
export function freeBuildRetryMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(60 * 60_000, 60_000 * 2 ** (failures - 1));
}

/** Badge tiers by reviewed weeks completed: ids 95-99. */
export const FREE_TRACK_TIERS: ReadonlyArray<{ id: number; weeks: number }> = [
  { id: 95, weeks: 1 },
  { id: 96, weeks: 4 },
  { id: 97, weeks: 12 },
  { id: 98, weeks: 26 },
  { id: 99, weeks: 52 },
];

type ChallengeLike = { opensAt: Date; closesAt: Date; missions: unknown };

/** Whether this challenge's week counts for the free track at all. */
export function countsForFreeTrack(c: ChallengeLike): boolean {
  if (c.opensAt.getTime() < FREE_TRACK_FROM.getTime()) return false;
  return (parseMissions(c.missions)?.length ?? 0) > 0;
}

/** Whether its completions can be built now (closed, plus the grace). */
export function readyToBuild(c: ChallengeLike, now: Date): boolean {
  return (
    countsForFreeTrack(c) &&
    now.getTime() >= c.closesAt.getTime() + FREE_TRACK_BUILD_GRACE_MS
  );
}

/** The next tier above `weeks` completed, or null past the last. */
export function nextFreeTier(weeks: number): { id: number; weeks: number; left: number } | null {
  const t = FREE_TRACK_TIERS.find((x) => x.weeks > weeks);
  return t ? { ...t, left: t.weeks - weeks } : null;
}

/**
 * Whether a player finished the week: every mission met and, when the week
 * also asks for badges, every one of them held. Free means no fee, not easier
 * missions (spec section 6).
 */
export function completedWeek(
  missionsMet: boolean,
  badgeIds: readonly number[],
  held: ReadonlySet<number>,
): boolean {
  return missionsMet && badgeIds.every((id) => held.has(id));
}
