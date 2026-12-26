/**
 * Who made an error response the phone got: our server, or something on the
 * way (the Opera proxy MiniPay goes through). From 12-24 to 12-26, all five
 * 504s that Sentry mailed (MINIKLAIM-3V, 3X, 3Y, 3S, 3R) had no 5xx in
 * Caddy's log at that moment. The proxy had given up and answered itself.
 *
 * The middleware puts `Server-Timing: mk` on every /api answer, errors
 * included, so the phone can tell. Routes that time themselves also send an
 * `app` entry (lib/server/serverTiming). Caddy adds `Via: 1.1 Caddy` to
 * everything it passes on from the app.
 *
 * Not covered: an error Caddy makes itself when no container answers
 * carries none of these, so it reads as "proxy". The MiniKlaimDown and
 * 5xx-spike alerts in Prometheus cover that case on the server side.
 */
export type ResponseOrigin = "server" | "proxy" | "unknown";

/** Server-Timing entry name the middleware adds to every /api answer. */
export const ORIGIN_MARK = "mk";

const SERVER_ENTRIES = new Set([ORIGIN_MARK, "app"]);

/**
 * Routes wrapped in withServerTiming (lib/server/serverTiming), which send
 * their own `app;dur` entry. The middleware leaves Server-Timing alone on
 * these: Next keeps a middleware header and drops the route's own one of the
 * same name, so marking them would lose the server time in ui_api_slow.
 * A test keeps this list in step with the wrapped routes.
 */
const SELF_TIMED = [
  /^\/api\/hexes$/,
  /^\/api\/users\/[^/]+\/runs\/pending-claim$/,
  /^\/api\/runs\/[^/]+\/claim$/,
];

export function selfTimed(pathname: string): boolean {
  return SELF_TIMED.some((r) => r.test(pathname));
}

function entryNames(header: string): string[] {
  return header.split(",").map((part) => (part.split(";")[0] ?? "").trim());
}

/** From a fetch() answer's headers. */
export function originFromHeaders(headers: { get(name: string): string | null }): ResponseOrigin {
  const timing = headers.get("server-timing");
  if (timing && entryNames(timing).some((n) => SERVER_ENTRIES.has(n))) return "server";
  const via = headers.get("via");
  if (via && /caddy/i.test(via)) return "server";
  return "proxy";
}

/**
 * From a resource timing entry's serverTiming list. A WebView without
 * the list says "unknown", which still alerts like "server" does.
 */
export function originFromTiming(
  entries: readonly { name: string }[] | undefined | null,
): ResponseOrigin {
  if (!entries) return "unknown";
  return entries.some((e) => SERVER_ENTRIES.has(e.name)) ? "server" : "proxy";
}
