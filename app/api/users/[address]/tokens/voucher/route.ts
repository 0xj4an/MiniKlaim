import { NextResponse } from "next/server";
import type { Address } from "viem";
import { db } from "@/lib/db";
import { hexes } from "@/lib/db/schema";
import { getChain, parseChainKey } from "@/lib/onchain/chains";
import { captureBatch } from "@/lib/onchain/hexes";
import { isHexesV4 } from "@/lib/onchain/hexesV4";
import {
  mintTokensLog as log,
  signMintTokensV4Voucher,
  signMintTokensVoucher,
  splitByToken,
  tokenlessOwnedWhere,
} from "@/lib/onchain/mintTokens";
import { markFoundTokens, pickV4Batch, stealCounts, stealMovesOn } from "@/lib/onchain/mintV4";
import { MINT_TOKENS_MAX, parseMintLimit } from "@/lib/onchain/sponsorRules";
import { addressesForPlayer } from "@/lib/players";

export const dynamic = "force-dynamic";

/**
 * Voucher for `mintTokens`: up to MINT_TOKENS_MAX of this wallet's recorded
 * blocks that have no token. The voucher binds the wallet as `msg.sender`, so
 * nobody else can use it, and the contract skips any hex that already has a
 * token, so a stale voucher cannot take one.
 *
 * Before signing, `ownerOf` is checked on-chain: the DB's token marker is only a
 * cache (a v1 token recaptured before the upgrade has no marker). Hexes found
 * to be tokens are marked, and one held by someone else is moved to this
 * wallet, its owner in the database, by the relayer.
 *
 * Hexes v4 (isHexesV4): recording no longer moves tokens, so the relayer
 * repair above is gone. The voucher instead carries, per hex, who holds its
 * token (zero for none), and the player's own convert moves the stolen ones
 * that have waited NFT_STEAL_HOLD_DAYS (lib/onchain/mintV4.ts). Answer:
 * `{ version: 4, h3Ids, holders, nonce, deadline, signature, ... }`.
 *
 * A batch that moves no NFT is signed as a v2 voucher even then: the v2
 * `mintTokens` mints the same blocks (it skips any that has a token, so it can
 * never take one), and MiniPay accepts it, while it refuses the new
 * 5-argument call (28 Dec 2026). Moves also wait for NFT_STEAL_MOVES=on; with
 * it off, a player with only stolen blocks ready gets a 409 `moves_paused`.
 *
 * Only for a client that asks for it (`{ voucherVersion: 4 }` in the body):
 * an app opened before the update would send a v4 voucher to the old
 * 4-argument `mintTokens`, and the player would pay for a revert. Such a
 * client still gets a v2 voucher for its blocks with no NFT (v2 stays valid
 * on v4), and a 409 `client_update` when only stolen blocks are left.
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
  if (!getChain(chainKey).hexesRecords) {
    return NextResponse.json({ error: "not available on this chain" }, { status: 409 });
  }

  const body = (await request.json().catch(() => null)) as { voucherVersion?: unknown } | null;
  const limit = parseMintLimit(body);
  const v4 = await isHexesV4(chainKey);
  const clientV4 = body?.voucherVersion === 4;

  if (v4 && clientV4) {
    const moves = stealMovesOn();
    let picked: Awaited<ReturnType<typeof pickV4Batch>>;
    try {
      picked = await pickV4Batch(db as never, {
        lower,
        linked: await addressesForPlayer(lower),
        chainKey,
        max: limit ?? MINT_TOKENS_MAX,
        moves,
      });
    } catch (e) {
      log.warn("ownerOf check failed", {
        player: lower,
        v4: true,
        error: e instanceof Error ? e.message.slice(0, 160) : String(e),
      });
      return NextResponse.json({ error: "chain read failed" }, { status: 503 });
    }
    if (picked.h3Ids.length === 0) {
      if (!moves && (await stealCounts(db as never, lower, await addressesForPlayer(lower))).ready > 0) {
        return NextResponse.json(
          { error: "moving stolen NFTs is paused", reason: "moves_paused" },
          { status: 409 },
        );
      }
      return NextResponse.json({ error: "nothing to mint" }, { status: 409 });
    }
    if (picked.moving === 0) {
      // Only new NFTs: the v2 form, which MiniPay accepts.
      const v2 = await signMintTokensVoucher(lower as Address, picked.h3Ids, chainKey);
      if (!v2) {
        return NextResponse.json({ error: "voucher unavailable" }, { status: 503 });
      }
      log.info("mint voucher issued", {
        player: lower,
        count: picked.h3Ids.length,
        minting: picked.minting,
        chainKey,
        v4: true,
        form: "v2",
      });
      return NextResponse.json(v2);
    }
    // Signed right after the holders were read (Reviewer, PR 837).
    const voucher = await signMintTokensV4Voucher(
      lower as Address,
      picked.h3Ids,
      picked.holders,
      chainKey,
    );
    if (!voucher) {
      return NextResponse.json({ error: "voucher unavailable" }, { status: 503 });
    }
    log.info("mint voucher issued", {
      player: lower,
      count: picked.h3Ids.length,
      minting: picked.minting,
      moving: picked.moving,
      chainKey,
      v4: true,
    });
    return NextResponse.json(voucher);
  }

  const rows = await db
    .select({ h3Id: hexes.h3Id })
    .from(hexes)
    .where(tokenlessOwnedWhere(lower))
    .orderBy(hexes.claimedAt)
    .limit(MINT_TOKENS_MAX * 2);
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
    log.warn("ownerOf check failed", {
      player: lower,
      error: e instanceof Error ? e.message.slice(0, 160) : String(e),
    });
    return NextResponse.json({ error: "chain read failed" }, { status: 503 });
  }

  if (split.existing.length > 0) {
    // With their holders, so on v4 they show up as stolen blocks later.
    await markFoundTokens(db as never, split.existing);
    const drift = split.existing
      .filter((e) => e.owner.toLowerCase() !== lower)
      .map((e) => e.h3);
    // On v4 recording moves nothing, so the repair would only spend gas.
    if (drift.length > 0 && !v4) {
      // The token sits with a previous owner. Recording it to this wallet moves it.
      const moved = await captureBatch(lower as Address, drift, chainKey);
      log.warn("token owner drift repaired", {
        player: lower,
        count: drift.length,
        ok: moved.ok,
        txHash: moved.ok === true ? moved.txHash : undefined,
      });
    }
  }

  // The client may ask for a smaller batch: the player pays the fee and it
  // grows with the count, so a wallet that cannot afford everything mints a
  // slice instead. Anything outside 1..MINT_TOKENS_MAX falls back to the max.
  const batch = split.tokenless.slice(0, limit ?? MINT_TOKENS_MAX);
  if (batch.length === 0) {
    if (v4 && (await stealCounts(db as never, lower, await addressesForPlayer(lower))).ready > 0) {
      return NextResponse.json(
        { error: "update the app", reason: "client_update" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "nothing to mint" }, { status: 409 });
  }
  const voucher = await signMintTokensVoucher(lower as Address, batch, chainKey);
  if (!voucher) {
    return NextResponse.json({ error: "voucher unavailable" }, { status: 503 });
  }
  log.info("mint voucher issued", { player: lower, count: batch.length, chainKey });
  return NextResponse.json(voucher);
}
