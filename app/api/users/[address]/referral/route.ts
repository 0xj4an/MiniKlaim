import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import { getChain } from "@/lib/onchain/chains";
import { requestHasOwnerKey } from "@/lib/ownerKey";
import { ensurePlayer } from "@/lib/players";
import { referralClickedAt, referralSource } from "@/lib/referralInput";
import { saveReferral } from "@/lib/referrals";

const log = createLogger("api:referral");

export const dynamic = "force-dynamic";

/**
 * Save who shared the link that brought this new player: body
 * { ref, src?, clickedAt? } with the sharer's username, where the link was
 * opened from (x, wa, fb, other) and when it was clicked (ISO time or epoch
 * ms, last 7 days). A bad src is "other"; a missing, stale or bad clickedAt
 * is not saved (crew v1, B016). Answers { saved } (false when it does not
 * apply: unknown name, own name, already saved, no click time, a run in the
 * last 30 days, or a new player made before the click).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  const body = (await request.json().catch(() => ({}))) as {
    ref?: unknown;
    src?: unknown;
    clickedAt?: unknown;
  };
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
  const src = referralSource(body.src);
  const clickedAt = referralClickedAt(body.clickedAt, new Date());
  const result = await saveReferral(db, { address: lower, ref, src, clickedAt });
  log.info("referral", { address: lower, ref, src, clickedAt: clickedAt?.toISOString() ?? null, ...result });
  return NextResponse.json({ saved: result.saved });
}
