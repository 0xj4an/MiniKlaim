import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import { getChain } from "@/lib/onchain/chains";
import { requestHasOwnerKey } from "@/lib/ownerKey";
import { ensurePlayer } from "@/lib/players";
import { saveReferral } from "@/lib/referrals";

const log = createLogger("api:referral");

export const dynamic = "force-dynamic";

/**
 * Save who shared the link that brought this new player: body { ref } with
 * the sharer's username. Answers { saved } (false when it does not apply:
 * unknown name, own name, already saved, or the player has run before).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  const body = (await request.json().catch(() => ({}))) as { ref?: unknown };
  const ref = typeof body.ref === "string" ? body.ref.trim().toLowerCase() : "";
  if (!/^0x[a-f0-9]{40}$/.test(lower) || !/^[a-z0-9_]{3,20}$/.test(ref)) {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }
  if (!(await requestHasOwnerKey(request, lower))) {
    return NextResponse.json(
      { error: "this phone cannot act for this wallet", code: "proof-needed" },
      { status: 403 },
    );
  }
  // A new wallet may have no player yet; its first run would create one.
  await ensurePlayer(lower, getChain("celo").chainId);
  const result = await saveReferral(db, { address: lower, ref });
  log.info("referral", { address: lower, ref, ...result });
  return NextResponse.json({ saved: result.saved });
}
