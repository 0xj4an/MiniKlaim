import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { crewVisible } from "@/lib/crew/publicGate";
import { crewFor, playerIdOf } from "@/lib/crew/read";
import { requestHasOwnerKey } from "@/lib/ownerKey";

export const dynamic = "force-dynamic";

/**
 * The player's own crew (score, live private rank, members) and the crew they
 * joined (B016). Private, so it needs this phone's owner key for the wallet.
 * Hold reasons never leave the server: a held crew only shows underReview.
 * Before CREW_PUBLIC_FROM, 404 outside the preview list.
 */
export async function GET(request: Request) {
  const address = (new URL(request.url).searchParams.get("address") ?? "").toLowerCase();
  if (!isAddress(address)) {
    return NextResponse.json({ error: "bad-address" }, { status: 400 });
  }
  if (!crewVisible(address)) {
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  }
  if (!(await requestHasOwnerKey(request, address))) {
    return NextResponse.json(
      { error: "this phone cannot act for this wallet", code: "proof-needed" },
      { status: 403 },
    );
  }
  const playerId = await playerIdOf(address);
  if (!playerId) return NextResponse.json({ crew: null, memberOf: null });
  return NextResponse.json(await crewFor(playerId));
}
