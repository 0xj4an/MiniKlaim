import { NextResponse } from "next/server";
import { getAnalytics } from "@/lib/stats/analytics";

export const dynamic = "force-dynamic";

/**
 * Public analytics dashboard endpoint. Powers the `/stats` page and the
 * MiniPay listing evaluators. The work and its cache live in
 * lib/stats/analytics (B023).
 */
export async function GET() {
  const payload = await getAnalytics();
  return NextResponse.json(payload, {
    headers: { "cache-control": "public, max-age=300" },
  });
}
