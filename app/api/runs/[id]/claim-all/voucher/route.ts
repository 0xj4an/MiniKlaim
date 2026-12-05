import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { Address } from "viem";
import { db } from "@/lib/db";
import { hexes, runs } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { computeEligibleBadgeIds } from "@/lib/onchain/badgeEligibility";
import { BadgeHoldingsUnavailable } from "@/lib/onchain/badgeHoldings";
import { badgeIdsHeldByPlayerAnyChain } from "@/lib/onchain/playerHeldBadges";
import { parseChainKey } from "@/lib/onchain/chains";
import { signClaimAllVoucher } from "@/lib/onchain/claimAllVoucher";

const log = createLogger("api:runs:claimAllVoucher");

export const dynamic = "force-dynamic";

/**
 * Issue the single EIP-712 voucher that settles a whole run through
 * MiniKlaimClaimRouter: this run's hexes plus every badge the player has earned
 * but does not hold yet, in one `claimAll` tx and therefore one wallet approval.
 *
 * MiniPay exposes a plain EIP-1193 provider with no EIP-5792, so bundling has to
 * happen in a contract rather than in the wallet.
 *
 * Returns 409 when there is nothing to settle and 503 when the router is not
 * deployed on this chain; the client falls back to the two-tx path on 503.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const chainKey = parseChainKey(
    new URL(request.url).searchParams.get("chain"),
  );

  const [run] = await db
    .select({ userAddress: runs.userAddress })
    .from(runs)
    .where(eq(runs.id, id))
    .limit(1);

  if (!run) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }

  const player = run.userAddress as Address;

  // Only hexes not yet settled. Hexes v2 records rather than tracking each id,
  // so resending a settled hex would count it twice in the on-chain metrics.
  const hexRows = await db
    .select({ h3Id: hexes.h3Id })
    .from(hexes)
    .where(and(eq(hexes.runId, id), isNull(hexes.mintedAt)));
  const h3Ids = hexRows.map((r) => r.h3Id);

  // Subtract badges held on any linked wallet, not only this address.
  // mintBatch only skips the address in the tx, so a badge already on the
  // player's other wallet would be offered again here. Other chains count
  // too: a badge is minted once, on one chain.
  const eligible = await computeEligibleBadgeIds(player);
  let badgeIds: bigint[];
  try {
    const held = new Set(await badgeIdsHeldByPlayerAnyChain(player, chainKey));
    badgeIds = eligible.filter((b) => !held.has(Number(b)));
  } catch (e) {
    if (!(e instanceof BadgeHoldingsUnavailable)) throw e;
    // The run's blocks still settle; its badges wait for a later claim,
    // when the other chain can be read again.
    log.warn("claimAll voucher without badges: holdings unreadable", {
      runId: id,
      chainKey,
      unreadable: e.chainKey,
    });
    badgeIds = [];
  }

  if (h3Ids.length === 0 && badgeIds.length === 0) {
    return NextResponse.json({ error: "nothing to claim" }, { status: 409 });
  }

  const result = await signClaimAllVoucher(
    player,
    h3Ids,
    badgeIds,
    id,
    chainKey,
  );
  if (result.ok !== true) {
    log.warn("claimAll voucher not issued", {
      runId: id,
      reason: result.reason,
    });
    return NextResponse.json(
      { error: "voucher unavailable", reason: result.reason },
      { status: 503 },
    );
  }

  return NextResponse.json(result.voucher);
}
