import { NextResponse } from "next/server";
import { userStats } from "@/lib/profile/userStats";

export const dynamic = "force-dynamic";

/**
 * A player's lifetime stats across linked wallets (lib/profile/userStats.ts),
 * kept a minute per wallet with one build in flight (B090b).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  return NextResponse.json(await userStats(address));
}
