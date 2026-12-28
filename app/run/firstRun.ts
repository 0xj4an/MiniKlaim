/**
 * A profile read after this run started counts it as the last run: lastRunAt
 * is the newest run's start. So "no earlier run" is lastRunAt empty or not
 * older than this run's own start (1 s of rounding allowed).
 */
export function isOnlyRun(
  lastRunAt: string | null,
  thisRunStartedAt: string | null,
): boolean {
  if (!lastRunAt) return true;
  if (!thisRunStartedAt) return false;
  return Date.parse(lastRunAt) >= Date.parse(thisRunStartedAt) - 1000;
}
