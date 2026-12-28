/**
 * The crew invite message: the invite line, then how to name the inviter in
 * the app (the @name fallback for a link that does not survive the trip into
 * MiniPay). Posts for X leave the @name out: there it would mention whoever
 * holds that handle on X.
 */
export function crewInviteText(
  t: (key: "crew.invite.text" | "crew.invite.codeLine") => string,
  username: string,
  dest?: string,
): string {
  const invite = t("crew.invite.text");
  if (dest === "x") return invite;
  return `${invite}. ${t("crew.invite.codeLine").replace("{name}", username)}`;
}
