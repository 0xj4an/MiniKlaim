/**
 * Retention over time for `/stats`: one point per cohort day (the UTC day of
 * a wallet's first run), pooled over that day and the six before it. Most
 * single days hold too few new players for a rate to mean anything, and a
 * plain average of daily rates lets a 3-player day weigh as much as a
 * 300-player day, so the rate is players who returned over new players,
 * both summed across the window.
 */

export type CohortDay = {
  day: string;
  size: number;
  r1: number;
  r7: number;
  r30: number;
};

export type RetentionPoint = {
  day: string;
  d1: number | null;
  d7: number | null;
  d30: number | null;
};

/** Cohort days pooled into one point: the day and the six before it. */
export const POOL_DAYS = 7;
/** Fewer new players than this in a window and the point is left empty. */
export const MIN_POOLED_COHORT = 30;

const OFFSETS = { d1: 1, d7: 7, d30: 30 } as const;
const RETURNED = { d1: "r1", d7: "r7", d30: "r30" } as const;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * `cohorts` must be consecutive UTC days, oldest first. `today` is the
 * current UTC day: a cohort's D-N is only known once day N after it has
 * fully passed, so later points stay null instead of reading low.
 */
export function poolRetention(cohorts: CohortDay[], today: string): RetentionPoint[] {
  return cohorts.map((c, i) => {
    const window = cohorts.slice(Math.max(0, i - POOL_DAYS + 1), i + 1);
    const size = window.reduce((s, w) => s + w.size, 0);
    const point: RetentionPoint = { day: c.day, d1: null, d7: null, d30: null };
    for (const k of ["d1", "d7", "d30"] as const) {
      if (addDays(c.day, OFFSETS[k]) >= today) continue;
      if (size < MIN_POOLED_COHORT) continue;
      const returned = window.reduce((s, w) => s + w[RETURNED[k]], 0);
      point[k] = returned / size;
    }
    return point;
  });
}
