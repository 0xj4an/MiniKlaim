/** One UTC day of a history; every other field is a metric (null: no value). */
export type HistoryDay = { day: string; [metric: string]: number | string | null };

/** A metric's value on a day, or null when it has none. */
export function metricValue(d: HistoryDay, key: string): number | null {
  const v = d[key];
  return typeof v === "number" ? v : null;
}

export type Range = "30" | "90" | "all";

/**
 * Public launch. Before it the game had a handful of test wallets (1 to 9 a
 * day from June), which took most of the "all" chart and flattened the rest.
 */
export const LAUNCH_DAY = "2026-10-07";

export function sliceRange<T extends { day: string }>(days: T[], range: Range): T[] {
  if (range === "all") return days.filter((d) => d.day >= LAUNCH_DAY);
  return days.slice(-Number(range));
}

/**
 * SVG paths for one series in a `w` x `h` box, zero at the bottom. A null
 * breaks the line instead of dropping it to zero. With `partialLast`, the
 * last point is a day still filling up, so it gets its own dashed segment
 * (`partial`) instead of reading as a real drop.
 */
export function linePath(
  values: Array<number | null>,
  max: number,
  w: number,
  h: number,
  partialLast = true,
): { line: string; area: string; partial: string | null } {
  const n = values.length;
  const x = (i: number) => (n === 1 ? w : (i / (n - 1)) * w);
  const y = (v: number) => h - (v / (max > 0 ? max : 1)) * h;
  const pt = (i: number) => `${x(i).toFixed(2)},${y(values[i] as number).toFixed(2)}`;

  const lastIdx = n - 1;
  const dashLast =
    partialLast && n >= 2 && values[lastIdx] !== null && values[lastIdx - 1] !== null;
  const solidUpTo = dashLast ? lastIdx - 1 : lastIdx;

  let line = "";
  let area = "";
  let start = -1;
  const close = (from: number, to: number) => {
    area += `M${x(from).toFixed(2)},${h}`;
    for (let i = from; i <= to; i++) area += `L${pt(i)}`;
    area += `L${x(to).toFixed(2)},${h}Z`;
  };
  for (let i = 0; i <= lastIdx; i++) {
    const v = values[i];
    if (v === null) {
      if (start >= 0) close(start, i - 1);
      start = -1;
      continue;
    }
    if (i <= solidUpTo) line += `${start < 0 ? "M" : "L"}${pt(i)}`;
    if (start < 0) start = i;
  }
  if (start >= 0) close(start, lastIdx);
  const partial = dashLast ? `M${pt(lastIdx - 1)}L${pt(lastIdx)}` : null;
  return { line, area, partial };
}

/** Largest value in the series, 0 when every day is empty. */
export function seriesMax(values: Array<number | null>): number {
  let max = 0;
  for (const v of values) if (v !== null && v > max) max = v;
  return max;
}
