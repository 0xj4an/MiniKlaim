import { and, inArray, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { Address, Hex } from "viem";
import { db } from "@/lib/db";
import { hexes } from "@/lib/db/schema";
import { getChain, parseChainKey } from "@/lib/onchain/chains";
import { captureBatch, hexesPublicClient } from "@/lib/onchain/hexes";
import { isHexesV4 } from "@/lib/onchain/hexesV4";
import { mintTokensLog as log, receivedBy, splitByToken } from "@/lib/onchain/mintTokens";
import { recordHolders } from "@/lib/onchain/mintV4";

export const dynamic = "force-dynamic";

/**
 * Record the tokens a player's `mintTokens` tx created. Everything is read from
 * the receipt (Transfer events from the zero address to the sender), so the
 * body only carries the tx hash and a forged call changes nothing.
 *
 * If a hex was recaptured between the voucher and the mint, the new token sits
 * with the minter while the database names someone else. The relayer records
 * it to the current owner, which moves the token.
 *
 * Hexes v4: a convert can also move tokens in from other wallets (Transfer
 * from a wallet to the sender); those count too. Every token received is
 * written to hex_token_holders with this time, which is what lets the
 * current owner of a block skip the wait when a late voucher took its NFT
 * (T&S R1). Recording moves nothing on v4, so there is no relayer repair:
 * the current owner converts it themselves.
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
  const body = (await request.json().catch(() => null)) as { txHash?: string } | null;
  const txHash = body?.txHash;
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return NextResponse.json({ error: "invalid txHash" }, { status: 400 });
  }

  const { hexesAddress } = getChain(chainKey);
  const client = hexesPublicClient(chainKey);
  const receipt = await client
    .waitForTransactionReceipt({ hash: txHash as Hex, timeout: 60_000 })
    .catch(() => null);
  if (!receipt) {
    return NextResponse.json({ error: "receipt not found" }, { status: 404 });
  }
  if (
    receipt.status !== "success" ||
    receipt.from.toLowerCase() !== lower ||
    receipt.to?.toLowerCase() !== hexesAddress.toLowerCase()
  ) {
    return NextResponse.json({ error: "not a mint by this wallet" }, { status: 400 });
  }

  const got = receivedBy(receipt.logs, hexesAddress, lower as Address);
  const minted = [...got.minted, ...got.moved.map((m) => m.h3)];
  if (minted.length === 0) {
    return NextResponse.json({ minted: 0 });
  }

  await db
    .update(hexes)
    .set({ tokenAt: sql`now()` })
    .where(inArray(hexes.h3Id, minted));
  const v4 = await isHexesV4(chainKey);

  // Holders (v4 only; before it the backfill fills them): only what the
  // chain still confirms, dated by the tx's block. The body can name any past
  // tx of this wallet, so neither the request time nor the receipt alone says
  // who holds the token now.
  if (v4) {
    try {
      const [block, now] = await Promise.all([
        client.getBlock({ blockNumber: receipt.blockNumber }),
        splitByToken(minted, chainKey),
      ]);
      await recordHolders(
        db as never,
        now.existing
          .filter((e) => e.owner.toLowerCase() === lower)
          .map((e) => ({ h3: e.h3, holder: lower })),
        new Date(Number(block.timestamp) * 1000),
      );
    } catch (e) {
      // The voucher routes read the chain again; a missed write only costs the
      // R1 shortcut for these hexes.
      log.warn("token holders not recorded", {
        player: lower,
        error: e instanceof Error ? e.message.slice(0, 160) : String(e),
      });
    }
  }

  if (v4) {
    log.info("tokens minted", {
      player: lower,
      count: minted.length,
      moved: got.moved.length,
      txHash,
      chainKey,
      v4: true,
    });
    return NextResponse.json({ minted: minted.length, moved: got.moved.length });
  }

  const drift = await db
    .select({ h3Id: hexes.h3Id, owner: hexes.ownerAddress })
    .from(hexes)
    .where(and(inArray(hexes.h3Id, minted), ne(hexes.ownerAddress, lower)));
  const byOwner = new Map<string, string[]>();
  for (const d of drift) byOwner.set(d.owner, [...(byOwner.get(d.owner) ?? []), d.h3Id]);
  for (const [owner, ids] of byOwner) {
    const moved = await captureBatch(owner as Address, ids, chainKey);
    log.warn("minted token recaptured meanwhile; moved to db owner", {
      minter: lower,
      owner,
      count: ids.length,
      ok: moved.ok,
    });
  }

  log.info("tokens minted", { player: lower, count: minted.length, txHash, chainKey });
  return NextResponse.json({ minted: minted.length });
}
