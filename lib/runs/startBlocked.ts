/**
 * Why the Start button on /run cannot be pressed right now, in the order the
 * button checks it: a wallet first, then location permission, then the move
 * mode, then the wait for an accurate fix. Null when Start is open (or only
 * busy starting).
 *
 * Measured so the first-run drop-off can be split by cause: of those who open
 * /run for the first time only about half start, and nothing said which of
 * these four held them.
 */
export type StartBlockedReason =
  "no_wallet" | "no_location" | "no_mode" | "no_fix";

export function startBlockedReason({
  canStart,
  locationReady,
  hasMode,
  holdForFix,
}: {
  canStart: boolean;
  locationReady: boolean;
  hasMode: boolean;
  /** Start is held while waiting for an accurate fix (first 12 s). */
  holdForFix: boolean;
}): StartBlockedReason | null {
  if (!canStart) return "no_wallet";
  if (!locationReady) return "no_location";
  if (!hasMode) return "no_mode";
  if (holdForFix) return "no_fix";
  return null;
}
