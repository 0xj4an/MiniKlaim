import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import { installHash } from "@/lib/installId";
import { recordInstall } from "@/lib/installRecord";
import { clientIp } from "@/lib/net/clientIp";
import { getChain } from "@/lib/onchain/chains";
import { requestHasOwnerKey } from "@/lib/ownerKey";
import { ensurePlayer } from "@/lib/players";
import { forgetUserRead } from "@/lib/profile/userReadCache";
import { saveCodeReferral } from "@/lib/referralCode";
import { noteFailedCode, playerMayTryCode, takeCodeTry } from "@/lib/referralCodeRateLimit";

const log = createLogger("api:referral-code");

export const dynamic = "force-dynamic";

/**
 * Save an invite typed as the inviter's username: body { code, installId? }.
 * The fallback for a friend whose invite link lost its ref on the way
 * (lib/referralCode.ts has the rules). Answers { saved } and nothing more:
 * an unknown name and a refused one look the same, so the answer cannot be
 * used to find usernames. 429 over the per-IP or per-player limits
 * (lib/referralCodeRateLimit.ts). installId as for links: only its hash is
 * kept, for the crew same-device hold.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  const body = (await request.json().catch(() => ({}))) as {
    code?: unknown;
    installId?: unknown;
  };
  const raw = typeof body.code === "string" ? body.code.trim().replace(/^@/, "").toLowerCase() : "";
  if (!/^0x[a-f0-9]{40}$/.test(lower) || raw.length === 0 || raw.length > 40) {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }
  if (!takeCodeTry(clientIp(request))) {
    return NextResponse.json({ error: "too many tries", code: "rate-limited" }, { status: 429 });
  }
  if (!(await requestHasOwnerKey(request, lower))) {
    return NextResponse.json(
      { error: "this phone cannot act for this wallet", code: "proof-needed" },
      { status: 403 },
    );
  }
  const playerId = await ensurePlayer(lower, getChain("celo").chainId);
  if (!playerMayTryCode(playerId)) {
    return NextResponse.json({ error: "too many tries", code: "rate-limited" }, { status: 429 });
  }
  // A malformed name is a failed try like an unknown one, and gets the same answer.
  const result = /^[a-z0-9_]{3,20}$/.test(raw)
    ? await saveCodeReferral(db, { address: lower, ref: raw })
    : ({ saved: false, reason: "unknown-ref" } as const);
  if (!result.saved) noteFailedCode(playerId);
  if (result.saved || result.reason === "already-set") {
    await recordInstall(playerId, installHash(body.installId));
  }
  // GET /api/users/[address] carries inviteCodeOpen: drop its kept copy.
  if (result.saved) await forgetUserRead(lower);
  // At warn so production keeps it; no wallet and no name, only the outcome.
  // inviter-cap is the T&S "log and refuse" case.
  log.warn("referral-code", { ...result });
  return NextResponse.json({ saved: result.saved });
}
