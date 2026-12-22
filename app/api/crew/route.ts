import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { ensureCrewWeek } from "@/lib/crew/autoWeek";
import { crewVisible } from "@/lib/crew/publicGate";
import { crewFor, playerIdOf } from "@/lib/crew/read";
import { INSTALL_ID_HEADER, installHash } from "@/lib/installId";
import { recordInstall } from "@/lib/installRecord";
import { requestHasOwnerKey } from "@/lib/ownerKey";

export const dynamic = "force-dynamic";

/**
 * The player's own crew (score, live private rank, members) and the crew they
 * joined (B016). Private, so it needs this phone's owner key for the wallet.
 * Hold reasons never leave the server: a held crew only shows underReview.
 * Before CREW_PUBLIC_FROM, 404 outside the preview list. An x-install-id
 * header records the phone (hash only) for the same-device hold. The first
 * crew read after Monday 00:00Z also stores the week that closed (B080).
 */
export async function GET(request: Request) {
  const address = (new URL(request.url).searchParams.get("address") ?? "").toLowerCase();
  if (!isAddress(address)) {
    return NextResponse.json({ error: "bad-address" }, { status: 400 });
  }
  if (!crewVisible(address)) {
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  }
  void ensureCrewWeek();
  if (!(await requestHasOwnerKey(request, address))) {
    return NextResponse.json(
      { error: "this phone cannot act for this wallet", code: "proof-needed" },
      { status: 403 },
    );
  }
  const playerId = await playerIdOf(address);
  if (!playerId) return NextResponse.json({ crew: null, memberOf: null });
  const view = await crewFor(playerId);
  // Only players in a crew (recruiter or member) have their phone recorded.
  if (view.crew || view.memberOf) {
    await recordInstall(playerId, installHash(request.headers.get(INSTALL_ID_HEADER)));
  }
  return NextResponse.json(view);
}
