import { sql, type SQL } from "drizzle-orm";
import { createLogger } from "@/lib/logger";

const log = createLogger("crew:merge");

type Exec = { execute: (q: SQL) => Promise<unknown> };

async function rows<T>(q: Exec, query: SQL): Promise<T[]> {
  return (await q.execute(query)) as unknown as T[];
}

export type CrewMerge = { recruits: number; invite: boolean; weeks: number };

/**
 * Carry a player's crew ties over to the player it is merged into, before the
 * old row is deleted (a wallet link that leaves it with no wallets). A player
 * is one player however many wallets they link, so neither side of an invite
 * may be lost to the merge:
 * - players it brought keep their recruiter, now `into`. The foreign key
 *   would otherwise set them to NULL and drop them from its crew;
 * - the invite that brought it moves to `into` when `into` has none;
 * - its frozen crew weeks move to `into`, except a week `into` already has.
 * An invite between the two halves of one player is dropped: nobody invites
 * themselves. Run it in the same transaction as the delete.
 */
export async function mergeCrewInto(
  q: Exec,
  from: string,
  into: string,
): Promise<CrewMerge> {
  if (from === into) return { recruits: 0, invite: false, weeks: 0 };

  // The two halves invited each other: that invite is gone with the merge.
  await q.execute(sql`
    UPDATE players SET referred_by_player = NULL
    WHERE id::text = ${into} AND referred_by_player::text = ${from}`);

  // A recruit of the old half who itself invited the kept half cannot follow:
  // it would be recruited by the player it recruited. It leaves the crew,
  // which is what the foreign key would have done.
  const loops = await rows<{ id: string }>(
    q,
    sql`
    UPDATE players AS y SET referred_by_player = NULL
    FROM players k
    WHERE k.id::text = ${into} AND y.id = k.referred_by_player
      AND y.referred_by_player::text = ${from}
    RETURNING y.id::text AS id`,
  );
  if (loops.length) log.info("crew recruit dropped, it invited the kept player", { count: loops.length });

  const moved = await rows<{ id: string }>(
    q,
    sql`
    UPDATE players SET referred_by_player = ${into}::uuid
    WHERE referred_by_player::text = ${from} AND id::text <> ${into}
    RETURNING id::text AS id`,
  );

  // The old half's own invite, unless the kept half has one, or it points at
  // the kept half, or at a player the kept half brought (a loop).
  const invite = await rows<{ id: string }>(
    q,
    sql`
    UPDATE players AS t SET referred_by_player = f.referred_by_player,
      referred_at = f.referred_at, referred_src = f.referred_src,
      referred_clicked_at = f.referred_clicked_at
    FROM players f
    WHERE t.id::text = ${into} AND f.id::text = ${from}
      AND t.referred_by_player IS NULL AND f.referred_by_player IS NOT NULL
      AND f.referred_by_player::text <> ${into}
      AND NOT EXISTS (
        SELECT 1 FROM players r
        WHERE r.id = f.referred_by_player AND r.referred_by_player::text = ${into})
    RETURNING t.id::text AS id`,
  );

  const weeks = await rows<{ week_start: string }>(
    q,
    sql`
    UPDATE crew_weekly AS c SET recruiter_player = ${into}::uuid
    WHERE c.recruiter_player::text = ${from}
      AND NOT EXISTS (
        SELECT 1 FROM crew_weekly k
        WHERE k.week_start = c.week_start AND k.recruiter_player::text = ${into})
    RETURNING c.week_start::text AS week_start`,
  );

  const result = { recruits: moved.length, invite: invite.length > 0, weeks: weeks.length };
  if (result.recruits || result.invite || result.weeks) log.info("crew ties merged", result);
  return result;
}
