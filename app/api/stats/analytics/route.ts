import { NextResponse } from "next/server";
import { analyticsForRequest } from "@/lib/stats/analytics";

export const dynamic = "force-dynamic";

/**
 * Public analytics dashboard endpoint. Powers the `/stats` page and the
 * MiniPay listing evaluators. The work and its cache live in
 * lib/stats/analytics (B023).
 */
export async function GET() {
  const payload = await analyticsForRequest();
  // No copy yet and the build is still running (it goes on in the
  // background): the page asks again after Retry-After.
  if (payload === null) {
    return NextResponse.json(
      { building: true },
      { status: 503, headers: { "retry-after": "10", "cache-control": "no-store" } },
    );
  }
  return NextResponse.json(payload, {
    headers: { "cache-control": "public, max-age=300" },
  });
}
