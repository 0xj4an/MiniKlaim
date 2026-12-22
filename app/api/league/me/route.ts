import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { leagueVisible } from "@/lib/league/publicGate";
import { leagueCard } from "@/lib/league/read";

export const dynamic = "force-dynamic";

/**
 * The home league card of a wallet: level, rank, group size, the gap to the
 * next place and when the week ends. `league: null` when the wallet has not
 * run in the last 4 weeks nor this week. `building: true` (with `league:
 * null`) while this week's groups are not built yet: the settle loop builds
 * them on Monday 00:00Z and this read never waits for it (B089). Before
 * LEAGUE_PUBLIC_FROM it answers 404 to wallets outside the preview list
 * (lib/league/publicGate.ts).
 */
export async function GET(request: Request) {
  const address = new URL(request.url).searchParams.get("address") ?? "";
  if (!isAddress(address)) {
    return NextResponse.json({ error: "bad-address" }, { status: 400 });
  }
  if (!leagueVisible(address)) {
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  }
  const league = await leagueCard(address);
  if (league === "building") return NextResponse.json({ league: null, building: true });
  return NextResponse.json({ league });
}
