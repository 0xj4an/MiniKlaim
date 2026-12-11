export type ActiveDay = { day: string; dau: number; wau: number; mau: number };
export type Range = "30" | "90" | "all";

/**
 * Public launch. Before it the game had a handful of test wallets (1 to 9 a
 * day from June), which took most of the "all" chart and flattened the rest.
 */
export const LAUNCH_DAY = "2026-10-07";

export function sliceRange(days: ActiveDay[], range: Range): ActiveDay[] {
  if (range === "all") return days.filter((d) => d.day >= LAUNCH_DAY);
  return days.slice(-Number(range));
}

/**
 * SVG paths for one series in a `w` x `h` box, zero at the bottom. The last
 * point is today, still filling up, so it gets its own dashed segment
 * (`partial`) instead of reading as a real drop.
 */
export function linePath(
  values: number[],
  max: number,
  w: number,
  h: number,
): { line: string; area: string; partial: string | null } {
  const n = values.length;
  if (n === 0) return { line: "", area: "", partial: null };
  const x = (i: number) => (n === 1 ? w : (i / (n - 1)) * w);
  const y = (v: number) => h - (v / Math.max(1, max)) * h;
  const pt = (i: number) => `${x(i).toFixed(2)},${y(values[i]).toFixed(2)}`;
  const solidEnd = n >= 2 ? n - 2 : 0;
  const solid = values.slice(0, solidEnd + 1).map((_, i) => `${i === 0 ? "M" : "L"}${pt(i)}`).join("");
  const area = `${values.map((_, i) => `${i === 0 ? "M" : "L"}${pt(i)}`).join("")}L${x(n - 1).toFixed(2)},${h}L${x(0).toFixed(2)},${h}Z`;
  const partial = n >= 2 ? `M${pt(n - 2)}L${pt(n - 1)}` : null;
  return { line: solid, area, partial };
}
