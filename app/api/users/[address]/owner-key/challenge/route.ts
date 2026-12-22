import { NextResponse } from "next/server";
import { parseChainKey } from "@/lib/onchain/chains";
import { createRekeyChallenge } from "@/lib/ownerKeyRekey";
import { isSecretHash } from "@/lib/ownerKeyRekeyRules";

export const dynamic = "force-dynamic";

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return (
    forwarded?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

/**
 * Start re-keying a wallet from this phone (B063). Body: { secretHash }, the
 * sha256 hex of a secret the phone keeps until it redeems. Answers the
 * calldata the wallet must send, in a 0-value tx, to `verifier` before
 * `expiresAt`. See lib/ownerKeyRekeyRules.ts.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(lower)) {
    return NextResponse.json({ error: "invalid address" }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as { secretHash?: unknown } | null;
  if (!isSecretHash(body?.secretHash)) {
    return NextResponse.json({ error: "missing secretHash" }, { status: 400 });
  }
  const chainKey = parseChainKey(new URL(request.url).searchParams.get("chain"));
  const result = await createRekeyChallenge({
    address: lower,
    chainKey,
    secretHash: body.secretHash,
    ip: clientIp(request),
  });
  if ("reason" in result) {
    return NextResponse.json(
      { error: result.reason },
      { status: result.reason === "rate-limited" ? 429 : 400 },
    );
  }
  return NextResponse.json({
    challengeId: result.challengeId,
    payload: result.payload,
    verifier: result.verifier,
    chainId: result.chainId,
    expiresAt: result.expiresAt,
  });
}
