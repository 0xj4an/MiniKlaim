import { NextResponse } from "next/server";
import type { Address } from "viem";
import { computeEligibleBadgeIds } from "@/lib/onchain/badgeEligibility";
import { withoutHeld } from "@/lib/onchain/badgeSet";
import { badgesContractAddress } from "@/lib/onchain/badges";
import { parseChainKey } from "@/lib/onchain/chains";
import { BadgeHoldingsUnavailable } from "@/lib/onchain/badgeHoldings";
import { heldBadgeIds } from "@/lib/onchain/heldBadgesCache";
import { badgeIdsHeldByPlayerAnyChain } from "@/lib/onchain/playerHeldBadges";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(lower)) {
    return NextResponse.json({ error: "invalid address" }, { status: 400 });
  }

  const url = new URL(request.url);
  const chainKey = parseChainKey(url.searchParams.get("chain"));
  const contract = badgesContractAddress(chainKey);
  if (!contract) {
    return NextResponse.json({ contract: null, heldIds: [] });
  }

  // Union across linked wallets. The finish card used to subtract only the
  // connected address, so badges already held on another wallet came back
  // as claimable after MiniPay cleared its cache. Kept copy, display only
  // (lib/onchain/heldBadgesCache.ts); claimable below reads the chain.
  const heldIds = await heldBadgeIds(lower, chainKey);

  let claimableIds: number[] | undefined;
  if (url.searchParams.get("claimable") === "1") {
    // Claimable means not held on any badge chain, the same rule the
    // vouchers and the sponsored mint apply, so the finish card does not
    // offer a badge the backend will refuse.
    const eligible = await computeEligibleBadgeIds(lower as Address);
    try {
      const heldAnywhere = await badgeIdsHeldByPlayerAnyChain(lower, chainKey);
      claimableIds = withoutHeld(eligible, heldAnywhere).map((id) =>
        Number(id),
      );
    } catch (e) {
      if (!(e instanceof BadgeHoldingsUnavailable)) throw e;
      claimableIds = [];
    }
  }

  return NextResponse.json({ contract, heldIds, claimableIds });
}
