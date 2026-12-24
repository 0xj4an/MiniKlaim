import { expectBadgeClaim } from "@/lib/onchain/heldBadgesCache";
import { NextResponse } from "next/server";
import type { Address } from "viem";
import { createLogger } from "@/lib/logger";
import { parseChainKey } from "@/lib/onchain/chains";
import { BadgeHoldingsUnavailable } from "@/lib/onchain/badgeHoldings";
import { claimableBadgeIds } from "@/lib/onchain/claimableBadges";
import { signBadgeVoucher } from "@/lib/onchain/badgeVoucher";
import { quoteMintGas } from "@/lib/onchain/mintFee";
import { estimateClaimGas } from "@/lib/onchain/sponsorRules";

const log = createLogger("api:badges:voucher");

export const dynamic = "force-dynamic";

/**
 * Issue an EIP-712 voucher so the player can submit `claimBadges` from their own
 * wallet (on-chain msg.sender = player, for attribution).
 *
 * Authorizes the badges the player has earned and does not already hold. It
 * used to authorize every badge they qualified for, because the contract skips
 * the ones the wallet owns, so the result was right and the drawer was not: a
 * player offered 3 badges was asked by MiniPay to confirm 28, and paid gas for
 * all of them. Re-submitting is still safe, since the contract skips anything
 * that landed in between.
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

  const chainKey = parseChainKey(new URL(request.url).searchParams.get("chain"));
  let badgeIds: bigint[];
  try {
    badgeIds = await claimableBadgeIds(lower as Address, chainKey);
  } catch (e) {
    if (!(e instanceof BadgeHoldingsUnavailable)) throw e;
    // A badge held on another chain must not be minted here too. If that
    // chain cannot be read, say no for now rather than risk a duplicate.
    log.warn("badge voucher refused: holdings unreadable", {
      player: lower,
      chainKey,
      unreadable: e.chainKey,
    });
    return NextResponse.json(
      { error: "badge check unavailable", reason: "holdings_unavailable" },
      { status: 503 },
    );
  }
  if (badgeIds.length === 0) {
    return NextResponse.json({ error: "no eligible badges" }, { status: 409 });
  }

  const result = await signBadgeVoucher(lower as Address, badgeIds, chainKey);
  // The player is about to mint: their held list must show it once it lands.
  if (result.ok === true) void expectBadgeClaim(lower);
  if (result.ok !== true) {
    log.warn("badge voucher not issued", { player: lower, reason: result.reason });
    return NextResponse.json(
      { error: "voucher unavailable", reason: result.reason },
      { status: 503 },
    );
  }

  // What the claim costs a player who pays it, in dollars, so the prompt can
  // say so before the wallet opens. Null when the chain cannot be read; the
  // prompt then shows no price rather than a wrong one.
  const feeUsd = await quoteMintGas(chainKey, estimateClaimGas(0, badgeIds.length));
  return NextResponse.json({ ...result.voucher, feeUsd });
}
