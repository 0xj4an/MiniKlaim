/**
 * A long run: past this, the capture pill takes turns with a reminder to
 * keep the screen on, because GPS pauses when the app is in the background
 * and the server may close a run it stops hearing from.
 */
export const LONG_RUN_MS = 30 * 60 * 1000;
/** One full turn of the pill: capture status, then the reminder. */
export const SCREEN_TIP_CYCLE_MS = 20_000;
/** How long the reminder holds the pill in each turn. */
export const SCREEN_TIP_SHOW_MS = 5_000;

/** Whether the pill shows the keep-the-screen-on reminder at `now`. */
export function screenTipShowing(startTime: number | null, now: number): boolean {
  if (startTime === null) return false;
  const past = now - startTime - LONG_RUN_MS;
  if (past < 0) return false;
  return past % SCREEN_TIP_CYCLE_MS >= SCREEN_TIP_CYCLE_MS - SCREEN_TIP_SHOW_MS;
}
