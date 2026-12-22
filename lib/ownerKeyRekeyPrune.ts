import { sql, type SQL } from "drizzle-orm";
import { REKEY_CHALLENGE_KEEP_DAYS } from "@/lib/ownerKeyRekeyRules";

/**
 * Data hygiene for re-key challenges (T&S, B063b note c): delete the ones
 * never used once they are REKEY_CHALLENGE_KEEP_DAYS old, and clear the IP of
 * the used ones at the same age. Used rows stay: they are the re-key history
 * Trust and Safety reviews. Runs from the retry-unminted job (every 4 h), which
 * passes its own connection (no import of lib/db, so no second pool).
 */
export async function pruneRekeyChallenges(db: {
  execute: (query: SQL) => Promise<unknown>;
}): Promise<{ deleted: number; cleared: number }> {
  const keep = sql`now() - make_interval(days => ${REKEY_CHALLENGE_KEEP_DAYS})`;
  const deleted = (await db.execute(sql`
    DELETE FROM owner_key_challenges
    WHERE used_at IS NULL AND expires_at < ${keep}
    RETURNING id`)) as unknown[];
  const cleared = (await db.execute(sql`
    UPDATE owner_key_challenges SET ip = NULL
    WHERE ip IS NOT NULL AND created_at < ${keep}
    RETURNING id`)) as unknown[];
  return { deleted: deleted.length, cleared: cleared.length };
}
