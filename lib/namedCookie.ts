/**
 * Set to "1" once this browser has seen a signed-in player with a name. The
 * home page reads it on the server to render the returning-player layout
 * straight away. It carries nothing about who the player is.
 */
export const NAMED_COOKIE = "mk_named";

/**
 * The height in px the home notice slot had on this browser's last visit,
 * so the server can hold that space while the notices load (B098). Only a
 * number: nothing about the player or what the notice said.
 */
export const NOTICE_COOKIE = "mk_notice_h";

/** The cookie's value as a height to reserve: 0 when absent or out of range. */
export function noticeHeightFromCookie(value: string | undefined): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 && n <= 400 ? n : 0;
}
