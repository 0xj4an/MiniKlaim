import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { leagueCard } from "@/lib/league/read";

export const dynamic = "force-dynamic";

/**
 * The home league card of a wallet: level, rank, group size, the gap to the
 * next place and when the week ends. `league: null` when the wallet has not
 * run in the last 4 weeks nor this week. Building the week happens here on
 * the first read after Monday 00:00Z.
 */
export async function GET(request: Request) {
  const address = new URL(request.url).searchParams.get("address") ?? "";
  if (!isAddress(address)) {
    return NextResponse.json({ error: "bad-address" }, { status: 400 });
  }
  const league = await leagueCard(address);
  return NextResponse.json({ league });
}
