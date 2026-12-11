/**
 * The comeback nudge: a player who paid an earlier weekly challenge and has
 * not entered this one hears about it once, while entries are open.
 *
 * Only shown when the card itself would offer the enter button: entries open,
 * not entered, and not already known to be out of reach of the missions (the
 * server refuses those entries, so nudging them would sell an entry with no
 * chance). `enteredBefore` missing means an older server: no nudge.
 */
export function comebackDue({
  address,
  entriesOpen,
  entered,
  enteredBefore,
  reachOk,
  outOfTime,
}: {
  address: string | null;
  entriesOpen: boolean;
  entered: boolean;
  enteredBefore: boolean | undefined;
  /** `player.reach.ok`; null or undefined when the server could not tell. */
  reachOk: boolean | null | undefined;
  /** The entry hook already learned the player is out of time. */
  outOfTime: boolean;
}): boolean {
  if (!address || !entriesOpen || entered) return false;
  if (enteredBefore !== true) return false;
  return !outOfTime && reachOk !== false;
}

/** Once per challenge per device. */
export function comebackKey(challengeId: string): string {
  return `miniklaim_challenge_comeback_${challengeId}`;
}
