import { expectBadgeClaim } from "@/lib/onchain/heldBadgesCache";
import {
  FEE_NATIVE_ONLY_HEADER,
  FEE_SHORTFALL_HEADER,
} from "@/lib/onchain/sponsorHeaders";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import type { Address, Hex } from "viem";
import { db } from "@/lib/db";
import { runs, sponsoredMints } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { parseChainKey } from "@/lib/onchain/chains";
import { BadgeHoldingsUnavailable } from "@/lib/onchain/badgeHoldings";
import { claimableBadgeIds } from "@/lib/onchain/claimableBadges";
import { addressesForPlayer } from "@/lib/players";
import { mintBadgesBatch } from "@/lib/onchain/badges";
import { hexesPublicClient } from "@/lib/onchain/hexes";
import {
  badgeCapWei,
  type BadgeReservation,
  reserveBadgeBudget,
  settleBadgeReservation,
} from "@/lib/onchain/sponsorBudget";
import {
  checkRelayerBalance,
  playerCanPay,
  recordSponsored,
  sponsoredLast24h,
} from "@/lib/onchain/sponsor";
import {
  dailyBadgeCap,
  receiptFeeWei,
  RUN_TOKEN_HEADER,
  runTokenMatches,
} from "@/lib/onchain/sponsorRules";

const log = createLogger("api:badges:sponsor-mint");

export const dynamic = "force-dynamic";

/**
 * Replace the estimated fee of a sponsored badge mint with what its receipt
 * says it cost. Runs after the answer: the player does not wait on it, and
 * until it lands the estimate (which leans high) counts toward the ceiling.
 */
async function settleBadgeFee(
  txHash: Hex,
  chainKey: Parameters<typeof hexesPublicClient>[0],
) {
  try {
    const receipt = await hexesPublicClient(chainKey).waitForTransactionReceipt({
      hash: txHash,
      timeout: 120_000,
    });
    await db
      .update(sponsoredMints)
      .set({ feeWei: receiptFeeWei(receipt).toString() })
      .where(eq(sponsoredMints.txHash, txHash));
  } catch (e) {
    log.warn("badge sponsor fee left at estimate", {
      txHash,
      error: e instanceof Error ? e.message.slice(0, 180) : String(e),
    });
  }
}

/**
 * Relayer-mint eligible badges the player does not already hold on any
 * linked wallet, on any badge chain. The caller proves it is the player's client with the token
 * of one of the player's runs (`?runId=` plus the run token header). Refused
 * when the player can pay, and limited to `dailyBadgeCap` badges per wallet a
 * day: a player with more pending gets that many now and the rest later.
 *
 * With SPONSOR_BADGE_DAILY_CELO_CAP set, the gas of all sponsored badge
 * mints on Celo in a UTC day is also capped. Past it the answer is 429 with
 * reason `budget_cap`: the badges stay claimable, free tomorrow or paid now.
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
  const runId = url.searchParams.get("runId");
  if (!runId || !/^[0-9a-f-]{36}$/i.test(runId)) {
    return NextResponse.json({ error: "runId required" }, { status: 403 });
  }
  const [run] = await db
    .select({
      userAddress: runs.userAddress,
      claimTokenHash: runs.claimTokenHash,
    })
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);
  if (
    !run ||
    run.userAddress.toLowerCase() !== lower ||
    !runTokenMatches(run.claimTokenHash, request.headers.get(RUN_TOKEN_HEADER))
  ) {
    log.warn("badge sponsor refused: bad run token", { player: lower, runId });
    return NextResponse.json({ error: "not your run" }, { status: 403 });
  }

  // The same computation the player's own voucher uses, so the sponsored and
  // paid paths cannot drift apart again. Badges held on another chain count.
  let candidates: bigint[];
  try {
    candidates = await claimableBadgeIds(lower as Address, chainKey);
  } catch (e) {
    if (!(e instanceof BadgeHoldingsUnavailable)) throw e;
    log.warn("badge sponsor refused: holdings unreadable", {
      player: lower,
      chainKey,
      unreadable: e.chainKey,
    });
    return NextResponse.json(
      { error: "badge check unavailable", reason: "holdings_unavailable" },
      { status: 503 },
    );
  }
  if (candidates.length === 0) {
    return NextResponse.json({ minted: [] });
  }

  const shortfall = request.headers.get(FEE_SHORTFALL_HEADER) === "1";
  // Outside MiniPay a stablecoin balance cannot pay a fee, so it must
  // not count as the player being able to pay.
  const nativeOnly = request.headers.get(FEE_NATIVE_ONLY_HEADER) === "1";
  const pay = shortfall
    ? { canPay: false as const, via: undefined }
    : await playerCanPay(lower as Address, 0, candidates.length, chainKey, {
        nativeOnly,
      });
  if (pay.canPay) {
    log.warn("badge sponsor refused: player can pay", {
      player: lower,
      via: pay.via,
    });
    return NextResponse.json(
      { error: "player can pay", reason: "player_can_pay", via: pay.via },
      { status: 402 },
    );
  }
  // Per player, across every linked wallet.
  const allowance =
    dailyBadgeCap() - (await sponsoredLast24h(db, await addressesForPlayer(lower), "badges"));
  if (allowance <= 0) {
    log.warn("badge sponsor refused: daily cap", { player: lower });
    return NextResponse.json(
      { error: "daily limit", reason: "daily_cap" },
      { status: 429 },
    );
  }
  let batch = candidates.slice(0, allowance);

  // The day's ceiling on badge gas, across every player. The relayer's CELO
  // is what it protects, so it applies on Celo only.
  const capWei = chainKey === "celo" ? badgeCapWei() : null;
  let reservation: BadgeReservation | null = null;
  if (capWei !== null) {
    // Held under a lock before the tx is sent, so parallel claims cannot all
    // spend the same room. A price or database read that fails fits nothing.
    const gasPrice = await hexesPublicClient(chainKey)
      .getGasPrice()
      .catch(() => null);
    reservation =
      gasPrice === null
        ? null
        : await reserveBadgeBudget(db, {
            capWei,
            gasPrice,
            player: lower,
            runId,
            want: batch.length,
          }).catch((e: unknown) => {
            log.warn("badge budget unreadable; refusing", {
              error: e instanceof Error ? e.message.slice(0, 180) : String(e),
            });
            return null;
          });
    if (reservation === null) {
      log.warn("badge sponsor refused: daily budget", {
        event: "badge_budget_cap",
        player: lower,
        pending: candidates.length,
      });
      return NextResponse.json(
        { error: "daily budget", reason: "budget_cap" },
        { status: 429 },
      );
    }
    batch = batch.slice(0, reservation.count);
  }

  let result: Awaited<ReturnType<typeof mintBadgesBatch>>;
  try {
    result = await mintBadgesBatch(lower as Address, batch, chainKey);
  } catch (e) {
    // Give the room back now; a request that dies outright is covered by the
    // reservation's expiry (BADGE_RESERVATION_TTL_MINUTES).
    if (reservation) await settleBadgeReservation(db, reservation, null).catch(() => {});
    throw e;
  }
  if (result.ok !== true) {
    if (reservation) await settleBadgeReservation(db, reservation, null);
    log.warn("badge sponsor mint not done", {
      player: lower,
      reason: result.reason,
    });
    void checkRelayerBalance(chainKey);
    return NextResponse.json(
      { error: "mint unavailable", reason: result.reason },
      { status: 503 },
    );
  }

  if (reservation) {
    // Counted at its estimate until the receipt is in (settleBadgeFee).
    await settleBadgeReservation(db, reservation, {
      txHash: result.txHash,
      count: result.minted.length,
    });
    void settleBadgeFee(result.txHash, chainKey);
  } else {
    await recordSponsored(db, {
      address: lower,
      runId,
      kind: "badges",
      count: result.minted.length,
      txHash: result.txHash,
    });
  }
  void checkRelayerBalance(chainKey);
  void expectBadgeClaim(lower);
  return NextResponse.json({
    txHash: result.txHash,
    minted: result.minted.map((b) => b.toString()),
    // Badges still pending past today's allowance.
    remaining: candidates.length - batch.length,
  });
}
