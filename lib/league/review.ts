import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { PODIUM } from "@/lib/league/rules";

async function rows<T>(query: SQL, q: { execute: (s: SQL) => Promise<unknown> } = db): Promise<T[]> {
  return (await q.execute(query)) as unknown as T[];
}

export type WeekPodium = {
  key: string;
  level: string;
  rank: number;
  score: number;
  daysPlayed: number;
  wallets: string[];
  held: boolean;
};

/** The podiums of a closed week, for Trust and Safety's Monday review. */
export async function weekPodiums(weekStart: string): Promise<WeekPodium[]> {
  const found = await rows<{
    member_key: string;
    level: string;
    final_rank: number;
    score: number;
    days_played: number;
    badge_held: boolean;
    wallets: string[] | null;
  }>(sql`
    SELECT m.member_key, g.level, m.final_rank, m.score, m.days_played, m.badge_held,
      (SELECT array_agg(w.address ORDER BY w.address) FROM player_wallets w
        WHERE w.player_id::text = m.member_key) AS wallets
    FROM league_members m JOIN league_groups g ON g.id = m.group_id
    WHERE m.week_start = ${weekStart} AND m.final_rank <= ${PODIUM} AND m.score > 0
    ORDER BY g.position, m.final_rank`);
  return found.map((r) => ({
    key: r.member_key,
    level: r.level,
    rank: r.final_rank,
    score: r.score,
    daysPlayed: r.days_played,
    wallets: r.wallets ?? [r.member_key],
    held: r.badge_held,
  }));
}

export type ReviewResult =
  | { ok: true; podiums: number; held: number }
  | { ok: false; reason: "not-closed" | "already-reviewed" | "not-a-podium"; key?: string };

/**
 * Mark a closed week reviewed after T&S signed it off (the Wednesday mark).
 * `hold` lists member keys (player id or wallet) whose podium T&S held: they
 * keep their rank and move up, but do not count for a badge.
 */
export async function markWeekReviewed(weekStart: string, hold: string[]): Promise<ReviewResult> {
  return db.transaction(async (tx) => {
    const [week] = await rows<{ closed_at: string | null; reviewed_at: string | null }>(
      sql`SELECT closed_at, reviewed_at FROM league_weeks WHERE week_start = ${weekStart} FOR UPDATE`,
      tx,
    );
    if (!week?.closed_at) return { ok: false, reason: "not-closed" } as const;
    if (week.reviewed_at) return { ok: false, reason: "already-reviewed" } as const;
    const podiums = await rows<{ member_key: string }>(
      sql`SELECT member_key FROM league_members
        WHERE week_start = ${weekStart} AND final_rank <= ${PODIUM} AND score > 0`,
      tx,
    );
    const keys = new Set(podiums.map((p) => p.member_key));
    for (const key of hold) {
      if (!keys.has(key)) return { ok: false, reason: "not-a-podium", key } as const;
    }
    for (const key of hold) {
      await tx.execute(sql`UPDATE league_members SET badge_held = true
        WHERE week_start = ${weekStart} AND member_key = ${key}`);
    }
    await tx.execute(sql`UPDATE league_weeks SET reviewed_at = now() WHERE week_start = ${weekStart}`);
    return { ok: true, podiums: keys.size, held: hold.length } as const;
  });
}
