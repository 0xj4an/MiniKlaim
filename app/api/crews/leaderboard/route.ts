import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { crewVisible } from "@/lib/crew/publicGate";
import { crewLeaderboard } from "@/lib/crew/read";

export const dynamic = "force-dynamic";

/**
 * "Top crews": the last week Trust and Safety reviewed, top 10, with the
 * recruiter's public name, crew size and score only. Before CREW_PUBLIC_FROM
 * it answers 404 unless `address` is a preview wallet.
 */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("address");
  const address = raw && isAddress(raw) ? raw : null;
  if (!crewVisible(address)) {
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  }
  return NextResponse.json(await crewLeaderboard());
}
