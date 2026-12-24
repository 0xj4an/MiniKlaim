// Gate in front of `npm run challenges:settle`. Plain node (no tsx), so a
// skipped pass costs a few milliseconds and not the 15-50 s of tsx startup
// that every settle pass spends before its first query.
//
// Other projects' jobs load the shared host at minutes :00-:03 and :30-:33
// (SRE, 2026-12-24), and app calls slow down then. A settle pass whose start
// (startup included) would land in those minutes is skipped; the loop sleeps
// 300 s and the next pass runs at about :05 or :35. The weekly draw, league
// build and payouts wait at most one pass for it.
//
// Exit 0 = skip this pass, exit 1 = run it (package.json:
// `node scripts/settle-busy-minute.mjs || tsx scripts/challenges.ts settle`).
// SETTLE_SKIP_BUSY=0 turns the gate off.

/** Seconds before :00 / :30 from which a start is skipped: startup runs into the busy minute. */
export const LEAD_S = 60;
/** Busy minutes after :00 / :30. */
export const BUSY_S = 4 * 60;

/** True when a settle pass starting at `now` should be skipped. */
export function inBusyWindow(now) {
  const s = (now.getUTCMinutes() % 30) * 60 + now.getUTCSeconds();
  return s < BUSY_S || s >= 30 * 60 - LEAD_S;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const now = new Date();
  if (process.env.SETTLE_SKIP_BUSY !== "0" && inBusyWindow(now)) {
    console.log(
      now.toISOString(),
      "settle pass skipped: busy minute on the host",
    );
    process.exit(0);
  }
  process.exit(1);
}
