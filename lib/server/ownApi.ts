import { headers } from "next/headers";

type RouteHandler = (
  request: Request,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;

/**
 * The routes our own pages read, answered in this process.
 *
 * Going out through the public address made every share preview a request
 * from the Docker bridge (172.18.0.1) back through Caddy, so all of them
 * shared one rate-limit bucket per route. On 27 Nov 2026 Facebook's crawler
 * asked for one profile card 965 times in 11 minutes: 681 of the 1,014 self
 * calls were refused with our own 429, the previews were drawn as "player not
 * found", app CPU went 17x and the site was down for 5 minutes (P189).
 * Calling the handler directly needs no DNS, no proxy and no rate limit.
 */
const IN_PROCESS: Array<{
  pattern: RegExp;
  param: string;
  load: () => Promise<RouteHandler>;
}> = [
  {
    pattern: /^\/api\/profile\/([^/?#]+)$/,
    param: "username",
    load: async () =>
      (await import("@/app/api/profile/[username]/route")).GET as RouteHandler,
  },
  {
    pattern: /^\/api\/runs\/([^/?#]+)\/summary$/,
    param: "id",
    load: async () =>
      (await import("@/app/api/runs/[id]/summary/route")).GET as RouteHandler,
  },
];

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Fetch one of this app's own API routes from a server component.
 *
 * The profile page asked for it through the public address the request came
 * in on (`https://miniklaim.fun/api/...`), so a server already holding the
 * answer went out through DNS and the proxy to reach itself. On 10 Nov 2026
 * that lookup failed (`getaddrinfo EAI_AGAIN miniklaim.fun`, MINIKLAIM-1Y)
 * and the page threw.
 *
 * Routes listed in IN_PROCESS (below the imports) skip the network
 * entirely. For any other path the public address is still tried first, because it is the one that works
 * everywhere, in dev and behind any proxy. When that request cannot be made
 * at all, the same path is asked of this process on the loopback address,
 * which needs no DNS. An answer with an error status is returned as it is:
 * only a request that never got an answer is retried.
 */
export async function fetchOwnApi(path: string): Promise<Response> {
  for (const route of IN_PROCESS) {
    const match = route.pattern.exec(path);
    if (!match) continue;
    const handler = await route.load();
    return handler(new Request(`http://in-process${path}`), {
      params: Promise.resolve({ [route.param]: safeDecode(match[1]) }),
    });
  }
  const h = await headers();
  const host = h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "http";
  const base = host ? `${proto}://${host}` : "";
  try {
    return await fetch(`${base}${path}`, { cache: "no-store" });
  } catch (first) {
    const port = process.env.PORT?.trim() || "3000";
    try {
      return await fetch(`http://127.0.0.1:${port}${path}`, {
        cache: "no-store",
      });
    } catch {
      // The first failure is the one worth reporting: it names the address
      // that should have worked.
      throw first;
    }
  }
}
