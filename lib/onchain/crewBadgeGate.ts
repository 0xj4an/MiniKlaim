/**
 * Crew badges 56-63 (B019) stay closed until crew v1.1 holds are live and
 * Trust and Safety signed the hold list off (planes/B016-crew.md: "No badge,
 * including Crew member, mints before v1.1 is live"). Null keeps them closed:
 * no claim, no progress, no group on the profile. Opening them is a one-line
 * change here, set to the instant of the sign-off, through a reviewed PR.
 *
 * Opened 2026-12-22 20:01Z: the owner asked to switch everything on ("solo
 * prende todo ya") and Trust and Safety agreed, because crewBadgeStats gives
 * nothing until a crew week is reviewed (no crew_weeks row was reviewed when
 * this opened), so nobody can claim 56-63 before T&S signs the first week.
 */
export const CREW_BADGES_LIVE_AT: Date | null = new Date("2026-12-22T20:01:00Z");

/** Whether the crew badges count now. */
export function crewBadgesLive(
  now: Date = new Date(),
  liveAt: Date | null = CREW_BADGES_LIVE_AT,
): boolean {
  return liveAt !== null && now.getTime() >= liveAt.getTime();
}

export type CrewBadgeStats = {
  countedRecruits: number;
  crewBlocks: number;
  /** 1 when the player is a counted member of a crew that is not held. */
  crewMember: number;
};

export const NO_CREW: CrewBadgeStats = { countedRecruits: 0, crewBlocks: 0, crewMember: 0 };
