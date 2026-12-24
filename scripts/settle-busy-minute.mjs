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

import { inBusyWindow } from "./settle-busy-window.mjs";

// Runs unconditionally: no "am I the main module" check that could fall
// through to a silent skip of every pass.
const now = new Date();
if (process.env.SETTLE_SKIP_BUSY !== "0" && inBusyWindow(now)) {
  console.log(
    now.toISOString(),
    "settle pass skipped: busy minute on the host",
  );
  process.exit(0);
}
process.exit(1);
