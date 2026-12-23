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

/** What the Start button says, in the order a player can act on it. */
export type StartLabel =
  | "connecting"
  | "signIn"
  | "starting"
  | "noLocation"
  | "pickMode"
  | "findingLocation"
  | "start";

/**
 * The Start button's text (B099). A disabled button used to read "Start"
 * while it waited for location permission, so players tapped it and nothing
 * happened (29 players, 66 taps). Each reason now has its own words.
 *
 * Location that is off comes before the move mode, because it needs the
 * player to act outside the app. Location that is still being asked for
 * comes after it: that usually settles by itself while they pick.
 */
export function startLabel({
  canStart,
  walletPending,
  isBusy,
  geo,
  hasMode,
}: {
  canStart: boolean;
  /** The wallet or its active-run check has not answered yet. */
  walletPending: boolean;
  isBusy: boolean;
  geo: "granted" | "pending" | "off";
  hasMode: boolean;
}): StartLabel {
  if (!canStart) return walletPending ? "connecting" : "signIn";
  if (isBusy) return "starting";
  if (geo === "off") return "noLocation";
  if (!hasMode) return "pickMode";
  if (geo === "pending") return "findingLocation";
  return "start";
}
