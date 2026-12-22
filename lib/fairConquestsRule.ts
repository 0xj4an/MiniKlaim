/**
 * Badge conquest count under the B055 companion rule, the pure part of
 * fairConquestsOf (lib/fairConquests.ts).
 *
 * users.conquests goes back to launch but the capture log only to 8 Dec
 * 2026, so subtracting the logged companion captures alone would leave a
 * farming pair with most of its older count (one player of the pair T&S found
 * had over 8,000 conquests, 712 of them logged, all 712 from the partner).
 * The share of logged captures that were not companion ones is applied to the
 * whole count instead (T&S 2026-12-22: about 0.97 for a normal player, about
 * 0.05 for the pair), and the result never exceeds the plain subtraction.
 */
export function fairConquests(
  total: number,
  logged: number,
  companion: number,
): number {
  const minus = Math.max(0, total - companion);
  if (logged <= 0 || companion <= 0) return minus;
  const share = Math.min(1, companion / logged);
  return Math.min(minus, Math.round(total * (1 - share)));
}
