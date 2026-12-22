import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { leagueVisible } from "@/lib/league/publicGate";
import { leagueResult } from "@/lib/league/read";
import { weekStartOf } from "@/lib/league/rules";

export const dynamic = "force-dynamic";

/**
 * A closed week's result for a wallet (last week by default): final rank,
 * blocks, whether it was a podium, and where the player sits now. Before
 * LEAGUE_PUBLIC_FROM, 404 outside the preview list (lib/league/publicGate.ts).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const address = url.searchParams.get("address") ?? "";
  if (!isAddress(address)) {
    return NextResponse.json({ error: "bad-address" }, { status: 400 });
  }
  if (!leagueVisible(address)) {
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  }
  const week = url.searchParams.get("week");
  if (week !== null) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(week) ? new Date(`${week}T00:00:00Z`) : null;
    if (!day || Number.isNaN(day.getTime()) || weekStartOf(day) !== week) {
      return NextResponse.json({ error: "bad-week" }, { status: 400 });
    }
  }
  const result = await leagueResult(address, week);
  return NextResponse.json({ result });
}
