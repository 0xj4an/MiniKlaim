import { and, gte, inArray, isNotNull, lte } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { type Mission, type MissionRun, parseMissions } from "@/lib/challenges/missions";
import { type Challenge, runs } from "@/lib/db/schema";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

/**
 * The missions of a challenge. Throws when the stored value is not a list of
 * missions this code knows: a draw must stop there, not run without them.
 */
export function missionsOf(c: Pick<Challenge, "id" | "missions">): Mission[] {
  const missions = parseMissions(c.missions);
  if (!missions) throw new Error(`challenge ${c.id} has missions this build cannot read`);
  return missions;
}

/**
 * The runs that count for a challenge's missions: started once it opened and
 * finished before it closed, by any of the player's wallets. A run still open
 * at the close does not count, the same way a badge minted after the draw
 * does not, and neither do late blocks that landed after the close.
 */
export async function missionRunsOf(
  database: Db,
  wallets: readonly string[],
  c: Pick<Challenge, "opensAt" | "closesAt">,
): Promise<MissionRun[]> {
  if (wallets.length === 0) return [];
  const rows = await database
    .select({
      endedAt: runs.endedAt,
      timeZone: runs.timeZone,
      claimed: runs.hexesClaimed,
      reinforced: runs.hexesReinforced,
      lateAfterClose: runs.lateAfterClose,
    })
    .from(runs)
    .where(
      and(
        inArray(
          runs.userAddress,
          wallets.map((w) => w.toLowerCase()),
        ),
        isNotNull(runs.endedAt),
        gte(runs.startedAt, c.opensAt),
        lte(runs.endedAt, c.closesAt),
      ),
    );
  return rows.map((r) => ({
    endedAt: r.endedAt as Date,
    timeZone: r.timeZone,
    // Blocks that landed late, after a challenge this run counts for had
    // closed, never change it (lib/runs/lateClaims.ts).
    blocks: Math.max(0, r.claimed + r.reinforced - r.lateAfterClose),
  }));
}
