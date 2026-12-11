import { NextResponse } from "next/server";
import { allowLinkCheck } from "@/lib/linkCheckRateLimit";
import { parseChainKey } from "@/lib/onchain/chains";
import { checkLinkCode } from "@/lib/players";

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
 * Check a link code before the wallet sends the ownership tx: 404 for a
 * wrong or expired code, 409 when the address already belongs to the code's
 * player. Read only. The redeem endpoint still verifies everything against
 * the tx sender, so the client may go on to the tx if this call fails.
 */
export async function POST(request: Request) {
  if (!allowLinkCheck(clientIp(request))) {
    return NextResponse.json({ error: "rate-limited" }, { status: 429 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    code?: unknown;
    address?: unknown;
  };
  const code =
    typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (!code || !/^0x[a-f0-9]{40}$/i.test(address)) {
    return NextResponse.json({ error: "missing fields" }, { status: 400 });
  }
  const chainKey = parseChainKey(new URL(request.url).searchParams.get("chain"));
  const result = await checkLinkCode(code, chainKey, address);
  if (result.ok) return NextResponse.json({ ok: true });
  const reason = result.reason ?? "bad-code";
  return NextResponse.json(
    { error: reason },
    { status: reason === "bad-code" ? 404 : 409 },
  );
}
