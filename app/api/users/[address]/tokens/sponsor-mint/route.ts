import { eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { Address } from "viem";
import { db } from "@/lib/db";
import { hexes, runs } from "@/lib/db/schema";
import { getChain, parseChainKey } from "@/lib/onchain/chains";
import {
  hexesPublicClient,
  mintTokensForAvailable,
  mintTokensForBatch,
} from "@/lib/onchain/hexes";
import { isHexesV4 } from "@/lib/onchain/hexesV4";
import { describeRpcFailure } from "@/lib/onchain/rpcFailure";
import {
  mintedTo,
  mintTokensLog as log,
  receivedBy,
  splitByToken,
  tokenlessOwnedWhere,
} from "@/lib/onchain/mintTokens";
import { pickV4Batch, recordHolders } from "@/lib/onchain/mintV4";
import {
  checkRelayerBalance,
  playerCanPay,
  recordSponsored,
  sponsoredLast24h,
} from "@/lib/onchain/sponsor";
import { FEE_NATIVE_ONLY_HEADER } from "@/lib/onchain/sponsorHeaders";
import { addressesForPlayer } from "@/lib/players";
import {
  dailyTokenCap,
  estimateMintTokensGas,
  RUN_TOKEN_HEADER,
  runTokenMatches,
} from "@/lib/onchain/sponsorRules";

export const dynamic = "force-dynamic";

/**
 * Relayer-paid NFT mint for a player who cannot pay the fee (17 Nov 2026).
 * Up to `dailyTokenCap` NFTs per wallet a day; the player pays for more, or
 * comes back tomorrow. Same gate as the badge sponsor: `?runId=` of one of the
 * player's runs plus its `x-run-token`, so only the player's own client can
 * spend the relayer on their wallet. 402 when the player can pay, 429 past the
 * cap, 503 until the Hexes contract has `mintTokensFor`.
 *
 * Hexes v4: the same pick as the paid voucher (stolen blocks that waited
 * NFT_STEAL_HOLD_DAYS move too, through the 3-argument `mintTokensFor`), and
 * a move counts toward the daily free NFTs like a new one.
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
  const url = new URL(request.url);
  const chainKey = parseChainKey(url.searchParams.get("chain"));
  const { hexesAddress, hexesRecords } = getChain(chainKey);
  if (!hexesRecords) {
    return NextResponse.json({ error: "not available on this chain" }, { status: 409 });
  }

  const runId = url.searchParams.get("runId");
  if (!runId || !/^[0-9a-f-]{36}$/i.test(runId)) {
    return NextResponse.json({ error: "runId required" }, { status: 403 });
  }
  const [run] = await db
    .select({ userAddress: runs.userAddress, claimTokenHash: runs.claimTokenHash })
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);
  if (
    !run ||
    run.userAddress.toLowerCase() !== lower ||
    !runTokenMatches(run.claimTokenHash, request.headers.get(RUN_TOKEN_HEADER))
  ) {
    log.warn("nft sponsor refused: bad run token", { player: lower, runId });
    return NextResponse.json({ error: "not your run" }, { status: 403 });
  }

  if (!(await mintTokensForAvailable(chainKey))) {
    // Every 503 of this route says why: three went by on 20-22 Nov 2026 with
    // nothing in the log to tell these branches apart.
    log.warn("nft sponsor unavailable", { player: lower, reason: "not_upgraded" });
    return NextResponse.json({ error: "not available yet", reason: "not_upgraded" }, { status: 503 });
  }

  // Per player, across every linked wallet.
  const linked = await addressesForPlayer(lower);
  const allowance = dailyTokenCap() - (await sponsoredLast24h(db, linked, "tokens"));
  if (allowance <= 0) {
    return NextResponse.json({ error: "daily limit", reason: "daily_cap" }, { status: 429 });
  }
  const nativeOnly = request.headers.get(FEE_NATIVE_ONLY_HEADER) === "1";

  if (await isHexesV4(chainKey)) {
    let picked: Awaited<ReturnType<typeof pickV4Batch>>;
    try {
      picked = await pickV4Batch(db as never, { lower, linked, chainKey, max: allowance });
    } catch (e) {
      log.warn("nft sponsor unavailable", {
        player: lower,
        reason: "chain_read_failed",
        rpc: describeRpcFailure(e),
        v4: true,
      });
      return NextResponse.json({ error: "chain read failed" }, { status: 503 });
    }
    if (picked.h3Ids.length === 0) {
      return NextResponse.json({ error: "nothing to mint" }, { status: 409 });
    }
    const payV4 = await playerCanPay(lower as Address, picked.h3Ids.length, 0, chainKey, {
      nativeOnly,
      gas: estimateMintTokensGas(picked.h3Ids.length),
    });
    if (payV4.canPay) {
      return NextResponse.json(
        { error: "player can pay", reason: "player_can_pay", via: payV4.via },
        { status: 402 },
      );
    }
    const sent = await mintTokensForBatch(
      lower as Address,
      picked.h3Ids,
      chainKey,
      picked.holders,
    );
    if (sent.ok !== true) {
      log.warn("nft sponsor unavailable", {
        player: lower,
        reason: sent.reason,
        count: picked.h3Ids.length,
        v4: true,
      });
      void checkRelayerBalance(chainKey);
      return NextResponse.json({ error: "mint unavailable", reason: sent.reason }, { status: 503 });
    }
    const got = receivedBy(sent.receiptLogs, hexesAddress, lower as Address);
    const ids = [...got.minted, ...got.moved.map((m) => m.h3)];
    if (ids.length > 0) {
      await db.update(hexes).set({ tokenAt: sql`now()` }).where(inArray(hexes.h3Id, ids));
      // Dated by the block of the relayer's own tx, just mined.
      const blockNumber = sent.receiptLogs[0]?.blockNumber;
      const block = blockNumber
        ? await hexesPublicClient(chainKey)
            .getBlock({ blockNumber })
            .catch(() => null)
        : null;
      await recordHolders(
        db as never,
        ids.map((h3) => ({ h3, holder: lower })),
        block ? new Date(Number(block.timestamp) * 1000) : new Date(),
      );
    }
    await recordSponsored(db, {
      address: lower,
      runId,
      kind: "tokens",
      count: ids.length,
      txHash: sent.txHash,
    });
    void checkRelayerBalance(chainKey);
    log.info("sponsored nft mint", {
      player: lower,
      minted: got.minted.length,
      moved: got.moved.length,
      txHash: sent.txHash,
      v4: true,
    });
    return NextResponse.json({
      txHash: sent.txHash,
      minted: ids.length,
      moved: got.moved.length,
      remainingToday: Math.max(0, allowance - ids.length),
    });
  }

  const rows = await db
    .select({ h3Id: hexes.h3Id })
    .from(hexes)
    .where(tokenlessOwnedWhere(lower))
    .orderBy(hexes.claimedAt)
    .limit(allowance * 2);
  if (rows.length === 0) {
    return NextResponse.json({ error: "nothing to mint" }, { status: 409 });
  }
  let split: Awaited<ReturnType<typeof splitByToken>>;
  try {
    split = await splitByToken(
      rows.map((r) => r.h3Id),
      chainKey,
    );
  } catch (e) {
    log.warn("nft sponsor unavailable", {
      player: lower,
      reason: "chain_read_failed",
      rpc: describeRpcFailure(e),
    });
    return NextResponse.json({ error: "chain read failed" }, { status: 503 });
  }
  if (split.existing.length > 0) {
    // Already tokens on-chain: the DB marker was behind. The paid voucher
    // route also moves any held by a previous owner; this one only skips them.
    await db
      .update(hexes)
      .set({ tokenAt: sql`now()` })
      .where(
        inArray(
          hexes.h3Id,
          split.existing.map((e) => e.h3),
        ),
      );
  }
  const batch = split.tokenless.slice(0, allowance);
  if (batch.length === 0) {
    return NextResponse.json({ error: "nothing to mint" }, { status: 409 });
  }

  // Free only for a player who cannot pay this mint themselves.
  const pay = await playerCanPay(lower as Address, batch.length, 0, chainKey, {
    nativeOnly,
    gas: estimateMintTokensGas(batch.length),
  });
  if (pay.canPay) {
    return NextResponse.json(
      { error: "player can pay", reason: "player_can_pay", via: pay.via },
      { status: 402 },
    );
  }

  const result = await mintTokensForBatch(lower as Address, batch, chainKey);
  if (result.ok !== true) {
    log.warn("nft sponsor unavailable", {
      player: lower,
      reason: result.reason,
      count: batch.length,
    });
    void checkRelayerBalance(chainKey);
    return NextResponse.json({ error: "mint unavailable", reason: result.reason }, { status: 503 });
  }
  const minted = mintedTo(result.receiptLogs, hexesAddress, lower as Address);
  if (minted.length > 0) {
    await db.update(hexes).set({ tokenAt: sql`now()` }).where(inArray(hexes.h3Id, minted));
  }
  await recordSponsored(db, {
    address: lower,
    runId,
    kind: "tokens",
    count: minted.length,
    txHash: result.txHash,
  });
  void checkRelayerBalance(chainKey);
  log.info("sponsored nft mint", { player: lower, minted: minted.length, txHash: result.txHash });
  return NextResponse.json({
    txHash: result.txHash,
    minted: minted.length,
    remainingToday: Math.max(0, allowance - minted.length),
  });
}
