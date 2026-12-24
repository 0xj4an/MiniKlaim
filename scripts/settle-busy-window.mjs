// Window logic for scripts/settle-busy-minute.mjs, kept apart so the test can
// import it while the gate itself runs unconditionally.

/** Seconds before :00 / :30 from which a start is skipped: startup runs into the busy minute. */
export const LEAD_S = 60;
/** Busy minutes after :00 / :30. */
export const BUSY_S = 4 * 60;

/** True when a settle pass starting at `now` should be skipped. */
export function inBusyWindow(now) {
  const s = (now.getUTCMinutes() % 30) * 60 + now.getUTCSeconds();
  return s < BUSY_S || s >= 30 * 60 - LEAD_S;
}
