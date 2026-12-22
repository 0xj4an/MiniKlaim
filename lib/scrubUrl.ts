/**
 * What is left of a URL before it goes to Sentry or a session replay.
 *
 * Our own query strings carry where the player is (`/api/hexes?near=`,
 * `/api/nav/route?...`) and what they searched for, and the outside services
 * we call take coordinates in the path and keys in the query. So our URLs
 * keep the path and lose the query, and everyone else's keep the host only.
 */
const OWN_HOST = /(^|\.)miniklaim\.fun$|^localhost$|^127\.0\.0\.1$/;

export function scrubUrl(raw: string): string {
  if (raw.startsWith("/")) return raw.split(/[?#]/)[0] ?? "";
  try {
    const url = new URL(raw);
    if (!/^(https?|wss?):$/.test(url.protocol)) return raw;
    return OWN_HOST.test(url.hostname) ? `${url.origin}${url.pathname}` : url.origin;
  } catch {
    return raw;
  }
}

/** A path, or a full URL of ours. */
export function isOwnUrl(raw: string): boolean {
  if (raw.startsWith("/")) return true;
  try {
    return OWN_HOST.test(new URL(raw).hostname);
  } catch {
    return false;
  }
}

/** The same, for every URL inside a longer text such as "GET /api/hexes?near=1". */
export function scrubText(text: string): string {
  return text
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>)\]}]+/g, scrubUrl)
    .replace(/(^|[\s"'(])(\/[^\s"'<>)?#]*)[?#][^\s"'<>)]*/g, "$1$2");
}

/** Every string in a flat record; nested values are left out of the result as they are. */
export function scrubRecord(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([key]) => !/^(url|http)\.(query|fragment)$/.test(key))
      .map(([key, value]) => [key, typeof value === "string" ? scrubText(value) : value]),
  );
}
