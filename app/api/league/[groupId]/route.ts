import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { leagueVisible } from "@/lib/league/publicGate";
import { leagueBoard } from "@/lib/league/read";

export const dynamic = "force-dynamic";

/**
 * A group's board: live during its week, final once Sunday has passed.
 * Members with no run this week have rank and blocks null ("-" rows).
 * `address` is optional and only marks the caller's own row; before
 * LEAGUE_PUBLIC_FROM it must be a preview wallet, or the answer is 404.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ groupId: string }> },
) {
  const { groupId } = await params;
  const raw = new URL(request.url).searchParams.get("address");
  const address = raw && isAddress(raw) ? raw : null;
  if (!leagueVisible(address)) {
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  }
  const board = await leagueBoard(groupId, address);
  if (!board) return NextResponse.json({ error: "not-found" }, { status: 404 });
  return NextResponse.json(board);
}
