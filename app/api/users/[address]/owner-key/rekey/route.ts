import { NextResponse } from "next/server";
import type { Hex } from "viem";
import { parseChainKey } from "@/lib/onchain/chains";
import { redeemRekey } from "@/lib/ownerKeyRekey";

export const dynamic = "force-dynamic";

/**
 * Finish re-keying (B063). Body: { challengeId, secret, txHash }. When the
 * tx proves the wallet, answers { key, hadKey } and the key replaces any
 * other phone's. 202 while the tx is not readable yet, so the phone retries.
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
  const body = (await request.json().catch(() => null)) as {
    challengeId?: unknown;
    secret?: unknown;
    txHash?: unknown;
  } | null;
  const challengeId = typeof body?.challengeId === "string" ? body.challengeId : "";
  const txHash = typeof body?.txHash === "string" ? body.txHash.trim() : "";
  if (
    !/^[0-9a-f-]{36}$/i.test(challengeId) ||
    !/^0x[a-f0-9]{64}$/i.test(txHash)
  ) {
    return NextResponse.json({ error: "missing fields" }, { status: 400 });
  }
  const chainKey = parseChainKey(new URL(request.url).searchParams.get("chain"));
  const result = await redeemRekey({
    address: lower,
    chainKey,
    challengeId,
    secret: body?.secret,
    txHash: txHash as Hex,
  });
  // `in` narrows here: tsconfig has strict off, so `ok` alone does not.
  if (!("reason" in result)) {
    return NextResponse.json({ key: result.key, hadKey: result.hadKey });
  }
  const status =
    result.reason === "tx-pending"
      ? 202
      : result.reason === "too-many"
        ? 429
        : result.reason === "bad-challenge"
          ? 410
          : result.reason === "bad-secret"
            ? 403
            : 400;
  return NextResponse.json({ error: result.reason }, { status });
}
