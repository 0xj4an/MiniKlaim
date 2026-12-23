/**
 * Season results the badges read (B105): badge 103 "Season 1: city top 10"
 * and 104 "City duel winner".
 *
 * Owned by Backend: it fills this from the season tables once they exist,
 * counting only results Trust and Safety reviewed (the hold list applied),
 * once per player across linked wallets. Until then every player has 0, so
 * nobody can claim 103 or 104.
 */
export type SeasonBadgeCounts = {
  /** Reviewed seasons the player closed in the top 10 of their city. */
  seasonTop10: number;
  /** Reviewed city duels won with 2+ days played for the winning city. */
  cityDuelWins: number;
};

export const NO_SEASON: SeasonBadgeCounts = { seasonTop10: 0, cityDuelWins: 0 };

export async function seasonBadgeCounts(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  wallets: readonly string[],
): Promise<SeasonBadgeCounts> {
  return NO_SEASON;
}
