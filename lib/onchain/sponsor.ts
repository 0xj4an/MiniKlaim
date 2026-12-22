import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { erc20Abi, formatEther, parseAbi, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hexes, runs, sponsoredMints } from "@/lib/db/schema";
import { createLogger } from "@/lib/logger";
import { type ChainKey, getChain } from "@/lib/onchain/chains";
import {
  CAPTURE_CHUNK,
  CAPTURE_CHUNK_RECORDED,
  captureBatch,
  chunkIds,
  hexesPublicClient,
} from "@/lib/onchain/hexes";
import { getFallbackSignerKey, getSignerKey } from "@/lib/onchain/signer";
import {
  clearPendingSponsorTx,
  inFlightH3Ids,
  recordPendingSponsorTx,
  settlePendingSponsorTxs,
} from "@/lib/onchain/sponsorPending";
import {
  dailyCapWei,
  hexesFitToday,
  sponsorSpendToday,
} from "@/lib/onchain/sponsorBudget";
import {
  estimateClaimGas,
  feeInToken,
  feeWithBuffer,
  type MintStatus,
  playerTxMaxHexes,
  receiptFeeWei,
  relayerLowBalanceCelo,
  remainingHexAllowance,
  sponsorClaimsFloorCelo,
} from "@/lib/onchain/sponsorRules";
import { createSharedCache } from "@/lib/sharedCache";
import { TOKENS } from "@/lib/tokens";

const log = createLogger("onchain:sponsor");

export type Db = PostgresJsDatabase<Record<string, never>>;

// Celo's FeeCurrencyDirectory: token-per-CELO rate for each fee currency.
const FEE_CURRENCY_DIRECTORY: Partial<Record<ChainKey, Address>> = {
  celo: "0x15F344b9E6c3Cb6F0376A36A64928b13F62C6276",
};
const DIRECTORY_ABI = parseAbi([
  "function getExchangeRate(address token) view returns (uint256 numerator, uint256 denominator)",
]);

export type PayCheck = {
  canPay: boolean;
  /** CELO, or the stablecoin that covers the fee. */
  via?: string;
  feeWei: bigint;
};

/**
 * Whether the player could pay their own claim for `hexCount` hexes plus
 * `badgeCount` badges, in CELO or any one fee currency. Read failures count
 * as "cannot pay" so an RPC hiccup does not block a player who needs help;
 * the daily cap still bounds the cost.
 *
 * `nativeOnly` means the asking wallet can only pay gas in CELO, so a
 * stablecoin balance is not money it can spend on a fee. Every wallet but
 * MiniPay is in that position: CIP-64's `feeCurrency` is what makes a
 * stablecoin payable and the others reject the field: and checking their
 * stablecoins anyway answered "you can pay" to players who could not,
 * leaving the claim with nowhere to go.
 */
export async function playerCanPay(
  player: Address,
  hexCount: number,
  badgeCount: number,
  chainKey: ChainKey,
  {
    nativeOnly = false,
    gas: gasOverride,
  }: {
    nativeOnly?: boolean;
    /** The exact gas of the tx in question, for anything that is not a claim. */
    gas?: bigint;
  } = {},
): Promise<PayCheck> {
  const recorded = getChain(chainKey).hexesRecords;
  const gas = gasOverride ?? estimateClaimGas(hexCount, badgeCount, recorded);
  if (gasOverride === undefined && hexCount > playerTxMaxHexes(recorded)) {
    // One claim tx cannot carry this many hexes.
    return { canPay: false, feeWei: 0n };
  }
  const client = hexesPublicClient(chainKey);
  try {
    const gasPrice = await client.getGasPrice();
    const feeWei = feeWithBuffer(gas, gasPrice);
    const native = await client.getBalance({ address: player });
    if (native >= feeWei) return { canPay: true, via: "CELO", feeWei };
    if (nativeOnly) return { canPay: false, feeWei };

    const directory = FEE_CURRENCY_DIRECTORY[chainKey];
    const { feeCurrencies } = getChain(chainKey);
    if (!directory || feeCurrencies.length === 0) {
      return { canPay: false, feeWei };
    }
    for (const fc of feeCurrencies) {
      const [balance, rate] = await Promise.all([
        client.readContract({
          address: fc.token,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [player],
          // Same viem typing quirk as badges.ts: undefined, never [].
          authorizationList: undefined,
        }) as Promise<bigint>,
        client.readContract({
          address: directory,
          abi: DIRECTORY_ABI,
          functionName: "getExchangeRate",
          args: [fc.adapter],
          authorizationList: undefined,
        }) as Promise<readonly [bigint, bigint]>,
      ]);
      const decimals = TOKENS[fc.symbol].decimals;
      const need = feeInToken(
        feeWei,
        { numerator: rate[0], denominator: rate[1] },
        decimals,
      );
      if (need > 0n && balance >= need) {
        return { canPay: true, via: fc.symbol, feeWei };
      }
    }
    return { canPay: false, feeWei };
  } catch (e) {
    log.warn("player balance read failed; treating as cannot pay", {
      player,
      chainKey,
      error: e instanceof Error ? e.message.slice(0, 160) : String(e),
    });
    return { canPay: false, feeWei: 0n };
  }
}

export async function setMintStatus(db: Db, runId: string, status: MintStatus) {
  await db
    .update(runs)
    .set({ mintStatus: status, mintStatusAt: sql`now()` })
    .where(eq(runs.id, runId));
}

/** Hexes (or badge txs) the relayer paid for this wallet in the last 24h. */
export async function sponsoredLast24h(
  db: Db,
  address: string | string[],
  kind: "hexes" | "badges" | "tokens",
): Promise<number> {
  // Items, not transactions, for every kind: the caps are in blocks, badges
  // and NFTs. Pass every wallet of the player (addressesForPlayer) so the cap
  // is per player: once MiniPay lets wallets link, a player with three
  // wallets must not get three allowances.
  const wallets = (Array.isArray(address) ? address : [address]).map((a) => a.toLowerCase());
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${sponsoredMints.count}), 0)::int`,
    })
    .from(sponsoredMints)
    .where(
      and(
        inArray(sponsoredMints.userAddress, wallets),
        eq(sponsoredMints.kind, kind),
        gt(sponsoredMints.createdAt, sql`now() - interval '24 hours'`),
      ),
    );
  return row?.total ?? 0;
}

/**
 * When the oldest sponsored blocks of the last 24 h drop out of the window,
 * which frees that much of the daily allowance again. Null when nothing was
 * sponsored in the window (the allowance is whole).
 */
export async function hexAllowanceFreesAt(db: Db, address: string | string[]): Promise<Date | null> {
  const wallets = (Array.isArray(address) ? address : [address]).map((a) => a.toLowerCase());
  const [row] = await db
    .select({ oldest: sql<string | null>`min(${sponsoredMints.createdAt})` })
    .from(sponsoredMints)
    .where(
      and(
        inArray(sponsoredMints.userAddress, wallets),
        eq(sponsoredMints.kind, "hexes"),
        gt(sponsoredMints.createdAt, sql`now() - interval '24 hours'`),
      ),
    );
  if (!row?.oldest) return null;
  return new Date(new Date(row.oldest).getTime() + 24 * 3_600_000);
}

export async function recordSponsored(
  db: Db,
  entry: {
    address: string;
    runId: string | null;
    kind: "hexes" | "badges" | "tokens";
    count: number;
    txHash: string;
    /** What the tx cost, from its receipt. Counts toward the daily ceiling. */
    feeWei?: bigint;
  },
) {
  await db.insert(sponsoredMints).values({
    userAddress: entry.address.toLowerCase(),
    runId: entry.runId,
    kind: entry.kind,
    count: entry.count,
    txHash: entry.txHash,
    feeWei: entry.feeWei === undefined ? null : entry.feeWei.toString(),
  });
}

export type SponsorRunResult = {
  status: Extract<
    MintStatus,
    "sponsored" | "sponsor_capped" | "sponsor_failed" | "sponsor_deferred"
  >;
  minted: number;
  left: number;
  txHash?: string;
  error?: string;
  /**
   * Every unminted block of the run is in a tx already sent and not settled
   * yet (B082): nothing was sent now, and txHash is that tx. The run's
   * status is left as it is.
   */
  inFlight?: boolean;
};

/**
 * Relayer-mint a run's unminted hexes, up to what is left of the wallet's
 * daily allowance. Records each tx and sets the run's mint status:
 * `sponsor_failed` when the chain or relayer let us down (the cron retries
 * those), `sponsor_capped` when the allowance ran out, `sponsored` otherwise.
 *
 * With SPONSOR_DAILY_CELO_CAP set, each chunk must also fit in what is left
 * of today's ceiling and of the player's share of it. When it does not, the
 * run is `sponsor_deferred`: what fit is minted, the rest stays unminted for
 * the backlog to mint once a new day has room, and the player is not asked
 * to pay. Unset, this path is exactly the old one.
 */
export async function sponsorRunHexes(
  db: Db,
  opts: {
    runId: string;
    player: Address;
    chainKey: ChainKey;
    chunkSize?: number;
    /** Called with each tx hash as soon as it is sent, before its receipt. */
    onSent?: (txHash: string) => void;
  },
): Promise<SponsorRunResult> {
  const { runId, player, chainKey } = opts;
  // A tx sent earlier whose wait was cut short (a deploy, a crash) may be
  // mined: settle it from its receipt first, then leave out whatever is
  // still in flight, so no block goes out twice (B082).
  await settlePendingSponsorTxs(db, { runId }).catch((e: unknown) =>
    log.warn("pending sponsor txs not settled", {
      runId,
      error: e instanceof Error ? e.message.slice(0, 160) : String(e),
    }),
  );
  const flight = await inFlightH3Ids(db, runId);
  const rows = await db
    .select({ h3Id: hexes.h3Id })
    .from(hexes)
    .where(and(eq(hexes.runId, runId), isNull(hexes.mintedAt)));
  const all = rows.map((r) => r.h3Id).filter((h) => !flight.ids.has(h));
  if (all.length === 0 && rows.length > 0) {
    log.info("sponsor: every unminted block is in a tx in flight", { runId, txHash: flight.txHash });
    return { status: "sponsored", minted: 0, left: rows.length, txHash: flight.txHash ?? undefined, inFlight: true };
  }
  if (all.length === 0) {
    await setMintStatus(db, runId, "sponsored");
    return { status: "sponsored", minted: 0, left: 0 };
  }

  // Imported here, not at the top: lib/players opens the app's database at
  // load, and this module is also loaded by tests that have none.
  const wallets = await (await import("@/lib/players")).addressesForPlayer(
    player,
  );
  const allowance = remainingHexAllowance(
    await sponsoredLast24h(db, wallets, "hexes"),
  );
  const ids = all.slice(0, allowance);
  if (ids.length === 0) {
    await setMintStatus(db, runId, "sponsor_capped");
    log.warn("sponsor cap reached", { runId, player, pending: all.length });
    return { status: "sponsor_capped", minted: 0, left: all.length };
  }

  const client = hexesPublicClient(chainKey);
  const recorded = Boolean(getChain(chainKey).hexesRecords);
  const capWei = dailyCapWei();
  let minted = 0;
  let txHash: string | undefined;
  let deferred = false;
  const chunkSize =
    opts.chunkSize ?? (recorded ? CAPTURE_CHUNK_RECORDED : CAPTURE_CHUNK);
  for (const planned of chunkIds(ids, chunkSize)) {
    let chunk = planned;
    if (capWei !== null) {
      const fit = await hexesFitToday({
        capWei,
        recorded,
        spend: () => sponsorSpendToday(db, wallets),
        gasPrice: () => client.getGasPrice(),
      });
      if (fit.hexes < chunk.length) {
        deferred = true;
        log.warn("sponsor_deferred", {
          event: "sponsor_deferred",
          runId,
          player,
          by: fit.by,
          fits: fit.hexes,
        });
        if (fit.hexes <= 0) break;
        chunk = chunk.slice(0, fit.hexes);
      }
    }
    const result = await captureBatch(player, chunk, chainKey);
    let error: string | undefined;
    if (result.ok === true) {
      // Before anything else: from here these blocks are in flight, whatever
      // happens to this process while it waits for the receipt.
      await recordPendingSponsorTx(db, {
        txHash: result.txHash,
        runId,
        player,
        chainKey,
        h3Ids: chunk,
      }).catch((e: unknown) =>
        log.error("pending sponsor tx not recorded", {
          runId,
          txHash: result.txHash,
          error: e instanceof Error ? e.message.slice(0, 160) : String(e),
        }),
      );
      opts.onSent?.(result.txHash);
      const receipt = await client
        .waitForTransactionReceipt({ hash: result.txHash, timeout: 60_000 })
        .catch((e: unknown) => {
          error = e instanceof Error ? e.message : String(e);
          return null;
        });
      if (receipt?.status === "success") {
        await db
          .update(hexes)
          .set({
            mintedAt: sql`now()`,
            mintTxHash: result.txHash,
            ...(getChain(chainKey).hexesRecords ? {} : { tokenAt: sql`now()` }),
          })
          .where(inArray(hexes.h3Id, chunk));
        await recordSponsored(db, {
          address: player,
          runId,
          kind: "hexes",
          count: chunk.length,
          txHash: result.txHash,
          feeWei: receiptFeeWei(receipt),
        });
        await clearPendingSponsorTx(db, result.txHash);
        minted += chunk.length;
        txHash = result.txHash;
        // A trimmed chunk used up today's room: the rest waits.
        if (deferred) break;
        continue;
      }
      if (receipt) {
        // Reverted: nothing was minted and the blocks may go again.
        await clearPendingSponsorTx(db, result.txHash);
      }
      // No receipt within the wait: the row stays and the next attempt
      // settles it from the receipt before sending anything.
      error ??= `tx ${result.txHash} reverted`;
    } else {
      error = result.error || result.reason;
    }
    await setMintStatus(db, runId, "sponsor_failed");
    log.warn("sponsor mint failed", {
      runId,
      minted,
      error: error?.slice(0, 180),
    });
    void checkRelayerBalance(chainKey);
    return {
      status: "sponsor_failed",
      minted,
      left: all.length - minted,
      txHash,
      error,
    };
  }

  const left = all.length - minted;
  if (deferred && left > 0) {
    await setMintStatus(db, runId, "sponsor_deferred");
    log.warn("sponsor deferred: daily budget", {
      event: "sponsor_deferred",
      runId,
      player,
      hexes: left,
      minted,
    });
    void checkRelayerBalance(chainKey);
    return { status: "sponsor_deferred", minted, left, txHash };
  }
  const status = left > 0 ? "sponsor_capped" : "sponsored";
  await setMintStatus(db, runId, status);
  void checkRelayerBalance(chainKey);
  return { status, minted, left, txHash };
}

export type SponsorClaimState = {
  /** The run's blocks not on chain yet. 0: the claim is done. */
  unminted: number;
  mintStatus: string | null;
  /** The last relayer tx recorded for the run's blocks, if any. */
  txHash: string | null;
  /** A relayer tx sent for the run's blocks with no outcome yet (B082). */
  pendingTx: string | null;
};

/**
 * Where a run's sponsored claim stands, for a client whose POST timed out or
 * answered 202 (B081): it polls this instead of showing an error for a claim
 * the relayer already mined.
 */
export async function sponsorClaimState(db: Db, runId: string): Promise<SponsorClaimState> {
  const [run] = await db
    .select({ mintStatus: runs.mintStatus })
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);
  const [{ unminted }] = await db
    .select({ unminted: sql<number>`count(*)::int` })
    .from(hexes)
    .where(and(eq(hexes.runId, runId), isNull(hexes.mintedAt)));
  const [last] = await db
    .select({ txHash: sponsoredMints.txHash })
    .from(sponsoredMints)
    .where(and(eq(sponsoredMints.runId, runId), eq(sponsoredMints.kind, "hexes")))
    .orderBy(sql`${sponsoredMints.createdAt} DESC`)
    .limit(1);
  const flight = await inFlightH3Ids(db, runId);
  return {
    unminted,
    mintStatus: run?.mintStatus ?? null,
    txHash: last?.txHash ?? flight.txHash ?? null,
    pendingTx: flight.txHash,
  };
}

let lastAlertAt = 0;
/**
 * Whether the relayer is flush enough to pay every claim.
 *
 * Claiming a run became free on 4 Nov 2026, which is a standing cost rather
 * than a one-off: measured, about 7.9 CELO a day on top of the usual 3.5.
 * Tying it to the balance means the promise unwinds by itself. Above the
 * floor the relayer pays every claim; below it `playerCanPay` decides again,
 * exactly as it did before, so a drained relayer makes claims cost money
 * again instead of making them fail.
 *
 * Cached: this is read on the hot path of every claim, and the answer only
 * changes as the balance drifts. A read failure answers false, which is the
 * safe direction: the player is asked to pay rather than the claim being
 * sponsored against a balance nobody could confirm.
 */
/**
 * What the relayer can currently afford, and therefore whether the claim is
 * free. `celo` is null when the balance could not be read.
 *
 * The balance is cached rather than the verdict, because the number itself is
 * the thing nobody could see. It funds every claim since 4 Nov and the only
 * alarm was `relayerLowBalanceCelo` at 5 CELO, which is roughly a day of
 * runway: by then the free claim has already stopped being free and the
 * screen has been lying for a while. /api/health reports this so the trend is
 * visible from one request, days before it matters.
 */
export type RelayerFunding = {
  celo: number | null;
  floor: number;
  fundsClaims: boolean;
};

const claimFundingCache = createSharedCache<RelayerFunding>(60_000, {
  serveStaleWhileRevalidating: true,
});

export function relayerFunding(chainKey: ChainKey): Promise<RelayerFunding> {
  return claimFundingCache.get(chainKey, async () => {
    const floor = sponsorClaimsFloorCelo();
    try {
      const relayer = privateKeyToAccount(getSignerKey()).address;
      const client = hexesPublicClient(chainKey);
      const balance = await client.getBalance({ address: relayer });
      const celo = Number(formatEther(balance));
      let fundsClaims = celo >= floor;
      // A primary under the floor is not the end: the fallback key sends
      // whatever the primary cannot pay for (lib/onchain/relayerSend).
      const fallback = getFallbackSignerKey();
      if (!fundsClaims && fallback) {
        const spare = await client
          .getBalance({ address: privateKeyToAccount(fallback).address })
          .catch(() => 0n);
        fundsClaims = Number(formatEther(spare)) >= floor;
      }
      if (!fundsClaims) {
        log.warn("relayer below the claim floor; players pay their own claims", {
          chainKey,
          celo,
          floor,
        });
      }
      return { celo, floor, fundsClaims };
    } catch (e) {
      log.warn("relayer balance unreadable; players pay their own claims", {
        chainKey,
        message: e instanceof Error ? e.message : String(e),
      });
      // Unreadable means the player pays: the safe direction, since the
      // alternative is promising a free claim the relayer may not cover.
      return { celo: null, floor, fundsClaims: false };
    }
  });
}

export async function relayerFundsClaims(chainKey: ChainKey): Promise<boolean> {
  return (await relayerFunding(chainKey)).fundsClaims;
}

const ALERT_EVERY_MS = 30 * 60_000;

/**
 * Raise an alert when the relayer runs low. Sentry picks up the message in
 * the web service (and emails it); the cron logs it at error level. At most
 * once every 30 minutes per process.
 */
export async function checkRelayerBalance(chainKey: ChainKey): Promise<void> {
  try {
    const relayer = privateKeyToAccount(getSignerKey()).address;
    const balance = await hexesPublicClient(chainKey).getBalance({
      address: relayer,
    });
    const celo = Number(formatEther(balance));
    if (celo >= relayerLowBalanceCelo()) return;
    if (Date.now() - lastAlertAt < ALERT_EVERY_MS) return;
    lastAlertAt = Date.now();
    log.error("relayer balance low", { relayer, chainKey, celo });
    try {
      const Sentry = await import("@sentry/nextjs");
      Sentry.captureMessage("relayer balance low", {
        level: "error",
        tags: { relayer: "balance", chain: chainKey },
        extra: { relayer, celo },
        fingerprint: ["relayer-balance-low", chainKey],
      });
    } catch {
      // Sentry is not initialised outside the web service.
    }
  } catch (e) {
    log.warn("relayer balance check failed", {
      error: e instanceof Error ? e.message.slice(0, 160) : String(e),
    });
  }
}
