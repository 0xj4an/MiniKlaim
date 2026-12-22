import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { allCrews } from "@/lib/crew/read";
import { crewWeekOf, memberView, weekRange } from "@/lib/crew/rules";

export type CrewWeekRow = {
  recruiter: string;
  score: number;
  size: number;
  counted: number;
  held: boolean;
  holdReasons: string[];
};

/**
 * A closed week's crew figures, as the board will freeze them. Only members
 * who had joined by the week's end count toward its size.
 */
export async function crewWeekRows(week: string): Promise<CrewWeekRow[]> {
  const { end } = weekRange(week);
  const at = new Date(end.getTime() - 1);
  const crews = await allCrews(week, at);
  return crews
    .map((c) => {
      const joined = c.members.filter((m) => m.joinedAt < end);
      return {
        recruiter: c.recruiter,
        score: c.score,
        size: joined.length,
        counted: joined.filter((m) => memberView(m, week, at).countedAt).length,
        held: c.holds.length > 0,
        holdReasons: c.holds,
      };
    })
    .filter((r) => r.size > 0)
    .sort((a, b) => b.score - a.score);
}

/** Write a closed week's snapshot once. Refuses the current or a future week. */
export async function writeCrewWeek(
  week: string,
  now: Date = new Date(),
): Promise<{ ok: true; crews: number } | { reason: "not-closed" | "already-built" }> {
  if (week >= crewWeekOf(now)) return { reason: "not-closed" };
  // Cheap check first: a crew read calls this after every server start.
  const built = (await db.execute(
    sql`SELECT 1 FROM crew_weeks WHERE week_start = ${week}::date`,
  )) as unknown as unknown[];
  if (built.length > 0) return { reason: "already-built" };
  const rows = await crewWeekRows(week);
  return db.transaction(async (tx) => {
    const ins = (await tx.execute(sql`
      INSERT INTO crew_weeks (week_start) VALUES (${week}::date)
      ON CONFLICT DO NOTHING RETURNING week_start`)) as unknown as unknown[];
    if (ins.length === 0) return { reason: "already-built" as const };
    for (const r of rows) {
      const reasons = sql`ARRAY[${sql.join(
        r.holdReasons.map((h) => sql`${h}`),
        sql`, `,
      )}]::text[]`;
      await tx.execute(sql`
        INSERT INTO crew_weekly (week_start, recruiter_player, score, size, counted, held, hold_reasons)
        VALUES (${week}::date, ${r.recruiter}::uuid, ${r.score}, ${r.size}, ${r.counted}, ${r.held},
          ${r.holdReasons.length ? reasons : sql`'{}'::text[]`})`);
    }
    return { ok: true as const, crews: rows.length };
  });
}

/**
 * Mark a built week reviewed so the board shows it. `hold` lists recruiter
 * player ids T&S held at the review: they stay off the board.
 */
export async function markCrewWeekReviewed(
  week: string,
  hold: string[] = [],
): Promise<{ ok: true; held: number } | { reason: "not-built" | "already-reviewed" | "not-in-week" }> {
  const notInWeek = new Error("not-in-week");
  return db.transaction(async (tx) => {
    const [w] = (await tx.execute(sql`
      SELECT reviewed_at FROM crew_weeks WHERE week_start = ${week}::date FOR UPDATE`)) as unknown as {
      reviewed_at: Date | null;
    }[];
    if (!w) return { reason: "not-built" as const };
    if (w.reviewed_at) return { reason: "already-reviewed" as const };
    for (const id of hold) {
      const upd = (await tx.execute(sql`
        UPDATE crew_weekly SET held = true,
          hold_reasons = array_append(hold_reasons, 'review')
        WHERE week_start = ${week}::date AND recruiter_player::text = ${id}
        RETURNING recruiter_player`)) as unknown as unknown[];
      // Throw so the holds already written roll back.
      if (upd.length === 0) throw notInWeek;
    }
    await tx.execute(sql`UPDATE crew_weeks SET reviewed_at = now() WHERE week_start = ${week}::date`);
    return { ok: true as const, held: hold.length };
  }).catch((err) => {
    if (err === notInWeek) return { reason: "not-in-week" as const };
    throw err;
  });
}
