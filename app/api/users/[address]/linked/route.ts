import { NextResponse } from "next/server";
import { requestHasOwnerKey } from "@/lib/ownerKey";
import { addressesForPlayer } from "@/lib/players";

export const dynamic = "force-dynamic";

const ADDRESS = /^0x[0-9a-f]{40}$/;
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Every wallet address linked to this address's player (chain-agnostic).
 * Used by the client to color hexes as "mine" across every linked wallet, so
 * a run captured on wallet A shows green when connected as wallet B.
 *
 * Only the wallet's own phone may see its links: the request must carry this
 * wallet's owner key. Anyone else gets `[address]`, the same answer as a
 * wallet with no links, so the response does not tell whether links exist
 * (which wallets belong to one player is private; T&S 2027-01-02). The
 * client already treats `[address]` as "only this wallet is mine".
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  if (!ADDRESS.test(lower)) {
    return NextResponse.json({ error: "invalid-address" }, { status: 400, headers: PRIVATE });
  }
  if (!(await requestHasOwnerKey(request, lower))) {
    return NextResponse.json({ addresses: [lower] }, { headers: PRIVATE });
  }
  const addresses = await addressesForPlayer(lower);
  return NextResponse.json({ addresses }, { headers: PRIVATE });
}
