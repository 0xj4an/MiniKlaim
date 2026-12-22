import { asc, inArray, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { missionRunsOf, missionsOf } from "@/lib/challenges/missionRuns";
import { missionsDone } from "@/lib/challenges/missions";
import {
  type Challenge,
  challenges,
  freeTrackCompletions,
  freeTrackWeeks,
} from "@/lib/db/schema";
import { completedWeek, FREE_TRACK_BUILD_GRACE_MS, FREE_TRACK_FROM, readyToBuild } from "@/lib/freeTrack/rules";

type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;

async function rows<T>(db: Db, query: SQL): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

const list = (values: readonly string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

export type Completer = { key: string; wallets: string[] };

/**
 * Closed challenges whose free week is due and not built yet. Cheap: the
 * settle loop calls it every pass.
 */
export async function weeksToBuild(db: Db, now: Date): Promise<Challenge[]> {
  const due = new Date(now.getTime() - FREE_TRACK_BUILD_GRACE_MS);
  const found = await rows<{ id: string }>(
    db,
    sql`SELECT c.id FROM challenges c
        LEFT JOIN free_track_weeks w ON w.challenge_id = c.id
        WHERE w.challenge_id IS NULL
          AND c.opens_at >= ${FREE_TRACK_FROM.toISOString()}
          AND c.closes_at <= ${due.toISOString()}
        ORDER BY c.closes_at`,
  );
  if (found.length === 0) return [];
  const picked = await db
    .select()
    .from(challenges)
    .where(inArray(challenges.id, found.map((f) => f.id)))
    .orderBy(asc(challenges.closesAt));
  return picked.filter((c) => readyToBuild(c, now));
}

/**
 * Every player with a finished run inside the week, keyed like the leagues:
 * the player id when the wallet is linked, else the wallet. Each comes with
 * all of the player's wallets, since a mission counts runs across them.
 */
export async function playersOfWeek(
  db: Db,
  c: Pick<Challenge, "opensAt" | "closesAt">,
): Promise<Completer[]> {
  const keys = await rows<{ key: string }>(
    db,
    sql`SELECT DISTINCT coalesce(pw.player_id::text, r.user_address) AS key
        FROM runs r
        LEFT JOIN player_wallets pw ON pw.address = r.user_address
        WHERE r.ended_at IS NOT NULL
          AND r.started_at >= ${c.opensAt.toISOString()}
          AND r.ended_at <= ${c.closesAt.toISOString()}`,
  );
  const linked = keys.filter((k) => !k.key.startsWith("0x")).map((k) => k.key);
  const wallets = linked.length
    ? await rows<{ player_id: string; address: string }>(
        db,
        sql`SELECT player_id::text AS player_id, address FROM player_wallets
            WHERE player_id::text IN (${list(linked)})`,
      )
    : [];
  const byPlayer = new Map<string, string[]>();
  for (const w of wallets) {
    const got = byPlayer.get(w.player_id) ?? [];
    got.push(w.address.toLowerCase());
    byPlayer.set(w.player_id, got);
  }
  return keys.map((k) => ({
    key: k.key,
    wallets: k.key.startsWith("0x") ? [k.key] : (byPlayer.get(k.key) ?? []),
  }));
}

/**
 * Who finished the week: every mission over their runs and, when the week
 * asks for badges, every one held on any of their wallets.
 */
export async function completersOf(
  db: Db,
  c: Challenge,
  heldOf: (wallet: string) => Promise<number[]>,
): Promise<Completer[]> {
  const missions = missionsOf(c);
  const out: Completer[] = [];
  for (const p of await playersOfWeek(db, c)) {
    if (p.wallets.length === 0) continue;
    const met = missionsDone(missions, await missionRunsOf(db, p.wallets, c));
    if (!met) continue;
    const held = new Set<number>();
    if (c.badgeIds.length > 0) {
      for (const w of p.wallets) for (const id of await heldOf(w)) held.add(id);
    }
    if (completedWeek(met, c.badgeIds, held)) out.push(p);
  }
  return out;
}

/** Write the week and its completers in one go. Reviewed later (Wednesday). */
export async function writeWeek(db: Db, challengeId: string, completers: Completer[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(freeTrackWeeks)
      .values({ challengeId, completers: completers.length })
      .onConflictDoNothing();
    if (completers.length > 0) {
      await tx
        .insert(freeTrackCompletions)
        .values(completers.map((p) => ({ challengeId, playerKey: p.key, wallets: p.wallets })))
        .onConflictDoNothing();
    }
  });
}

function keyMatch(wallets: readonly string[]): SQL {
  const lower = wallets.map((w) => w.toLowerCase());
  return sql`(c.player_key IN (${list(lower)})
    OR c.player_key IN (SELECT player_id::text FROM player_wallets WHERE address IN (${list(lower)})))`;
}

/**
 * Weeks completed by the player behind `wallets`, counted once per week
 * across linked wallets. `reviewed` true: only weeks Trust and Safety signed
 * off (what the badges read); false: built weeks still waiting for it.
 */
export async function freeWeeksOf(
  db: Db,
  wallets: readonly string[],
  reviewed: boolean,
): Promise<number> {
  if (wallets.length === 0) return 0;
  const [r] = await rows<{ n: number }>(
    db,
    sql`SELECT count(DISTINCT c.challenge_id)::int AS n
        FROM free_track_completions c
        JOIN free_track_weeks w ON w.challenge_id = c.challenge_id
        WHERE NOT c.excluded
          AND ${reviewed ? sql`w.reviewed_at IS NOT NULL` : sql`w.reviewed_at IS NULL`}
          AND ${keyMatch(wallets)}`,
  );
  return r?.n ?? 0;
}
