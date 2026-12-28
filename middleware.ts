import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { MAINTENANCE } from "@/lib/maintenance";
import { limitPath } from "@/lib/net/apiRoute";
import { clientIp, limitKey } from "@/lib/net/clientIp";
import { hasBadRunId } from "@/lib/runs/runId";
import { ORIGIN_MARK, selfTimed } from "@/lib/net/responseOrigin";

const rateLimits = new Map<
  string,
  { count: number; resetAt: number; blocked: boolean }
>();

setInterval(() => {
  const now = Date.now();
  for (const [key, limit] of rateLimits.entries()) {
    if (now > limit.resetAt + 300000) {
      rateLimits.delete(key);
    }
  }
}, 300000);

/**
 * Every /api answer carries `Server-Timing: mk`, errors included, so the phone
 * can tell our 5xx from one the proxy in front of it made (lib/net/responseOrigin).
 * Routes that time themselves send `app;dur` instead: on a pass-through to
 * them the middleware adds nothing, or Next would drop the route's entry.
 */
export function middleware(request: NextRequest) {
  const res = handle(request);
  const passThrough = res.headers.has("x-middleware-next");
  if (!(passThrough && selfTimed(request.nextUrl.pathname))) {
    res.headers.append("Server-Timing", ORIGIN_MARK);
  }
  return res;
}

function handle(request: NextRequest): NextResponse {
  const pathname = request.nextUrl.pathname;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/static") ||
    pathname === "/api/health" ||
    // Scraped by Prometheus from one address, like the health probe.
    pathname === "/api/metrics" ||
    // Caddy's active health check asks this every two seconds from one IP:
    // rate-limited or put in maintenance it would answer 429 or 503 and take
    // both containers out of rotation. See app/api/ready/route.ts.
    pathname === "/api/ready"
  ) {
    return NextResponse.next();
  }

  // A run route with an id that is not a uuid can match no run: answer 400
  // here instead of letting the query throw a 500 (B027).
  if (hasBadRunId(pathname)) {
    return NextResponse.json({ error: "invalid_run_id" }, { status: 400 });
  }

  if (
    MAINTENANCE &&
    request.method !== "GET" &&
    request.method !== "HEAD"
  ) {
    return NextResponse.json({ error: "maintenance" }, { status: 503 });
  }

  const isWrite =
    (pathname.includes("/claim") ||
      pathname.includes("/finish") ||
      pathname.includes("/voucher") ||
      pathname === "/api/runs") &&
    request.method !== "GET";

  const key = `${limitKey(clientIp(request))}:${limitPath(pathname, isWrite)}`;
  const now = Date.now();
  const limit = rateLimits.get(key);

  const maxRequests = isWrite ? 30 : 60;
  const windowMs = 60000;

  if (limit) {
    if (now < limit.resetAt) {
      if (limit.blocked) {
        return NextResponse.json(
          {
            error: "Rate limit exceeded",
            retryAfter: Math.ceil((limit.resetAt - now) / 1000),
          },
          {
            status: 429,
            headers: {
              "Retry-After": String(Math.ceil((limit.resetAt - now) / 1000)),
            },
          },
        );
      }

      if (limit.count >= maxRequests) {
        limit.blocked = true;
        return NextResponse.json(
          {
            error: "Rate limit exceeded",
            retryAfter: Math.ceil((limit.resetAt - now) / 1000),
          },
          {
            status: 429,
            headers: {
              "Retry-After": String(Math.ceil((limit.resetAt - now) / 1000)),
            },
          },
        );
      }

      limit.count++;
    } else {
      rateLimits.set(key, { count: 1, resetAt: now + windowMs, blocked: false });
    }
  } else {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs, blocked: false });
  }

  const response = NextResponse.next();
  const current = rateLimits.get(key);
  if (current) {
    response.headers.set("X-RateLimit-Limit", String(maxRequests));
    response.headers.set("X-RateLimit-Remaining", String(maxRequests - current.count));
    response.headers.set("X-RateLimit-Reset", String(current.resetAt));
  }

  return response;
}

export const config = {
  matcher: "/api/:path*",
};
