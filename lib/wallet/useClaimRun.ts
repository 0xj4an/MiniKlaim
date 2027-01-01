"use client";

import {
  fetchWithRetry,
  isNetworkError,
  isSponsorInProgress,
} from "@/lib/client/netRetry";
import {
  postSponsorAndSettle,
  waitForClaimSettled,
} from "@/lib/wallet/claimSettled";
import { useCallback, useRef } from "react";
import { encodeFunctionData, type Address, type Hex } from "viem";
import { useWalletClient } from "wagmi";
import * as Sentry from "@sentry/nextjs";
import { reportIssue } from "@/lib/client/sentryReport";
import { track } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import { withAttribution } from "@/lib/onchain/attribution";
import { getChain } from "@/lib/onchain/chains";
import { heldFeeAdaptersForWallet } from "@/lib/wallet/feeSupport";
import { HEXES_CLAIM_ABI, hexesAddress } from "@/lib/onchain/hexesAbi";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import { clearRunClaiming, markRunClaiming } from "@/lib/wallet/claimInFlight";
import {
  clearRunConfirming,
  confirmingStillHolds,
  markRunConfirming,
} from "@/lib/wallet/claimConfirming";
import {
  nativeOnlyHeaders,
  shortfallHeaders,
} from "@/lib/onchain/sponsorHeaders";
import { walletPaysGasInToken } from "@/lib/wallet/feeSupport";
import { isUserRejection, playerHasNoFeeBalance } from "@/lib/wallet/playerFee";
import { sendWithFeeFallback } from "@/lib/wallet/sendWithFees";
import { useBalances } from "@/lib/wallet/useBalances";
import { reportDeclined, runTokenHeaders } from "@/lib/wallet/runTokens";
import {
  sponsorDeferred,
  sponsorHeld,
  sponsorRefusalFor,
  sponsorWantsPlayerToPay,
} from "@/lib/wallet/sponsorOutcome";

import { type ClaimCap, capFromRefusal } from "@/lib/runs/claimCap";
import { type CapPay, pickCapPay } from "@/lib/runs/capPay";

const log = createLogger("wallet:claimRun");

/**
 * Collapse the sponsor's answer into an outcome, for the call sites where the
 * player cannot take over: no wallet at all, or no voucher to sign. A
 * hand-over there is a failure, because there is nobody to hand it to.
 */
function orFailed(
  outcome: ClaimOutcome | "refused" | "player-pays",
): ClaimOutcome {
  return outcome === "refused" || outcome === "player-pays"
    ? "failed"
    : outcome;
}

export type ClaimOutcome =
  | "user-claimed"
  | "sponsored"
  /** Over today's sponsor ceiling: kept, minted later (B071). */
  | "deferred"
  /**
   * The run is on a Trust and Safety hold (B073): nothing minted, nothing
   * promised, and no effect on the player's other runs.
   */
  | "held"
  /** The relayer's tx is sent but not mined within the wait (B084). */
  | "confirming"
  | "no-hexes"
  /**
   * Today's free claims are used up (429 daily_cap) and the caller asked to
   * stop there (B030): no hand-over to the player's wallet, no retry. The
   * backlog mints the run by itself. `cap` holds the server's times.
   */
  | "capped"
  | "failed";

type Voucher = {
  tokenIds: string[];
  nonce: string;
  signature: Hex;
  contract: Address;
  chainId: number;
};

/**
 * Drives the post-finish on-chain hex mint on the active chain (Celo via
 * MiniPay/Farcaster, Soneium via Startale).
 *
 * The relayer is asked first, so finishing a run costs the player nothing.
 * Until 4 Nov 2026 it was the other way round, and the numbers said so: over
 * 7 days, 423 claims were signed and paid by players against 106 sponsored.
 * The server decides, and it only pays while its own balance is above the
 * claim floor, so this is a promise that unwinds by itself rather than one
 * that breaks.
 *
 * When the relayer hands the claim back (it is low on funds and the player
 * can pay, the wallet is past its daily allowance, or the relayer tx failed)
 * the player submits their own `claimRun`, gated by a backend EIP-712 voucher
 * so they are the on-chain msg.sender. A declined signature is never
 * sponsored afterwards: the player said no, and asking the relayer would
 * claim the run they just refused to claim.
 */
export function useClaimRun(address: `0x${string}` | null, enabled: boolean) {
  const { data: walletClient } = useWalletClient();
  const chainKey = useActiveChainKey();
  const balances = useBalances(address, enabled);
  const lastCap = useRef<ClaimCap | null>(null);
  // Past the daily free limit the card names the token it will charge
  // (pickCapPay); the send then uses exactly that one, not its own order.
  const forcedFee = useRef<{ adapter: Address | null } | null>(null);

  const sponsorFallback = useCallback(
    async (
      runId: string,
      shortfall = false,
      stopOnCap = false,
    ): Promise<ClaimOutcome | "refused" | "player-pays"> => {
      // Before an error is shown, ask the server whether the relayer's tx
      // landed anyway (B081, same as useClaimAll). This path serves the
      // home "Claim now" card and chains without a claim router.
      const settle = async (why: string) => {
        const w = await waitForClaimSettled(runId, chainKey, runTokenHeaders(runId));
        log.info("sponsor answer lost; claim status read", { runId, why, ...w });
        track("run_claim_settle_checked", {
          why,
          result: w.result,
          waited_ms: w.waitedMs,
        });
        if (w.result === "deferred") track("claim_deferred", { path: "two_tx" });
        return w.result;
      };
      try {
        const sent = await postSponsorAndSettle(
          `/api/runs/${runId}/sponsor-mint?chain=${chainKey}`,
          {
            method: "POST",
            headers: {
              ...runTokenHeaders(runId),
              ...shortfallHeaders(shortfall),
              ...nativeOnlyHeaders(!walletPaysGasInToken()),
            },
          },
          fetchWithRetry,
          settle,
          isNetworkError,
        );
        if (sent.kind === "settled") {
          return sent.result === "landed" ? "sponsored" : "deferred";
        }
        if (sent.kind === "unsettled" && sent.status === 202) {
          // The tx is out and the server keeps watching it: still
          // confirming, not a failed claim (B084, as in useClaimAll).
          log.warn("sponsored claim still confirming", { runId });
          track("run_claim_confirming", { had_badges: false, trigger: "two_tx" });
          markRunConfirming(runId);
          return "confirming";
        }
        if (sent.kind === "unsettled") {
          log.error("sponsored claim did not settle", { runId, status: sent.status });
          track("run_claim_failed", { trigger: `sponsor_unsettled_${sent.status}` });
          reportIssue("run sponsor mint did not settle", {
            level: "warning",
            tags: { claim: "sponsor" },
            fingerprint: ["run-sponsor-unsettled"],
            extra: { runId, status: sent.status },
          });
          return "failed";
        }
        const res = sent.res;
        if (await isSponsorInProgress(res)) {
          log.info("sponsor already in progress", { runId });
          return "sponsored";
        }
        if (stopOnCap && res.status === 429) {
          const cap = capFromRefusal(
            res.status,
            await res
              .clone()
              .json()
              .catch(() => null),
          );
          if (cap) {
            log.info("daily cap; claim stops", { runId });
            lastCap.current = cap;
            return "capped";
          }
        }
        if (sponsorWantsPlayerToPay(res.status)) {
          log.info("sponsor hands the claim to the player", {
            runId,
            status: res.status,
          });
          return "player-pays";
        }
        const refusal = sponsorRefusalFor(res.status);
        if (refusal) {
          log.warn("sponsor refused", { runId, status: res.status });
          return refusal;
        }
        if (!res.ok) {
          log.error("sponsor fallback failed", { runId, status: res.status });
          reportIssue("run sponsor mint failed", {
            level: "warning",
            tags: { claim: "sponsor" },
            fingerprint: ["run-sponsor-mint-failed"],
            extra: { runId, status: res.status },
          });
          return "failed";
        }
        const body: unknown = await res
          .clone()
          .json()
          .catch(() => null);
        if (sponsorHeld(body)) {
          log.info("sponsor claim held", { runId });
          track("claim_deferred", { path: "two_tx", held: true });
          return "held";
        }
        if (sponsorDeferred(body)) {
          log.info("sponsor claim deferred to the backlog", { runId });
          track("claim_deferred", { path: "two_tx" });
          return "deferred";
        }
        log.info("sponsored mint done", { runId });
        return "sponsored";
      } catch (e) {
        log.error("sponsor fallback threw", {
          runId,
          message: e instanceof Error ? e.message : String(e),
        });
        // Offline after the retries and the status wait: the player's signal,
        // not our bug (same as useClaimAll). The run stays pending.
        if (isNetworkError(e)) {
          reportIssue("sponsor unreachable after retries", {
            level: "warning",
            tags: { claim: "sponsor", network: "offline" },
            fingerprint: ["sponsor-unreachable"],
            extra: { runId, message: e instanceof Error ? e.message : String(e) },
          });
        } else {
          Sentry.captureException(e, {
            tags: { claim: "sponsor" },
            extra: { runId },
          });
        }
        return "failed";
      }
    },
    [chainKey],
  );

  const submit = useCallback(
    async (runId: string, stopOnCap: boolean): Promise<ClaimOutcome> => {
      const chain = getChain(chainKey);
      const contract = hexesAddress(chainKey);
      if (!walletClient || !address || !contract) {
        log.info("no wallet/contract; relayer mints", { runId });
        return orFailed(await sponsorFallback(runId, false, stopOnCap));
      }

      // The relayer first: the claim is free while it has the funds. Anything
      // other than a hand-over is final, including a 403 (this browser has no
      // run token, so the player's own voucher would be refused too).
      const sponsored = await sponsorFallback(runId, false, stopOnCap);
      if (sponsored !== "player-pays") return orFailed(sponsored);

      let voucher: Voucher;
      try {
        const res = await fetchWithRetry(
          `/api/runs/${runId}/voucher?chain=${chainKey}`,
          {
            method: "POST",
          },
        );
        if (res.status === 409) {
          log.info("run has no hexes", { runId });
          return "no-hexes";
        }
        if (!res.ok) throw new Error(`voucher status ${res.status}`);
        voucher = (await res.json()) as Voucher;
      } catch (e) {
        log.warn("voucher fetch failed; relayer mints", {
          runId,
          message: e instanceof Error ? e.message : String(e),
        });
        return orFailed(await sponsorFallback(runId, false, stopOnCap));
      }

      // Fee abstraction only where supported (Celo CIP-64). The relayer has
      // already been asked and handed the claim back, so there is nothing to
      // gain by asking it again here: the player pays, in a held stablecoin
      // if they have one and in CELO if they do not.
      const heldNow = heldFeeAdaptersForWallet(chain.feeCurrencies, balances);
      const forced = forcedFee.current;
      const held = !forced
        ? heldNow
        : forced.adapter
          ? heldNow.filter((f) => f.adapter === forced.adapter)
          : [];
      try {
        const data = encodeFunctionData({
          abi: HEXES_CLAIM_ABI,
          functionName: "claimRun",
          args: [
            voucher.tokenIds.map((t) => BigInt(t)),
            BigInt(voucher.nonce),
            voucher.signature,
          ],
        });
        // The card named a stablecoin and the wallet no longer holds it:
        // fail here rather than charge another token than the one shown.
        if (forced?.adapter && held.length === 0) {
          throw new Error("fee token shown on the card is no longer held");
        }
        // Held stablecoins first, then CELO if they are too short. A
        // stablecoin the card showed is the only try: no CELO behind it.
        const { result: txHash } = await sendWithFeeFallback(
          held,
          (fee) =>
            walletClient.sendTransaction({
              to: contract,
              data: withAttribution(data),
              chain: chain.chain,
              account: address,
              kzg: undefined,
              ...(fee ? { feeCurrency: fee.adapter } : {}),
            }),
          undefined,
          forced?.adapter ? { native: false } : undefined,
        );
        log.info("claimRun submitted by player", { runId, chainKey, txHash });
        await fetch(`/api/runs/${runId}/claimed?chain=${chainKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ txHash }),
        });
        return "user-claimed";
      } catch (e) {
        if (isUserRejection(e)) {
          log.warn("player claim declined", {
            runId,
            message: e instanceof Error ? e.message : String(e),
          });
          await reportDeclined(runId);
          return "failed";
        }
        log.warn("player claim failed; relayer mints", {
          runId,
          message: e instanceof Error ? e.message : String(e),
        });
        // The wallet failed and it was not a decline, so the player cannot
        // pay after all. `shortfall` tells the server to skip its own
        // affordability check, which is the one thing that changed since it
        // handed the claim over a moment ago.
        const retry = await sponsorFallback(runId, true, stopOnCap);
        return orFailed(retry === "player-pays" ? "failed" : retry);
      }
    },
    // The individual `balances.<sym>` values are memoized inside useBalances,
    // so listing them keeps the callback stable across renders. Depending on
    // `balances` directly (a new object each render) would re-create the
    // callback on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      walletClient,
      address,
      chainKey,
      balances.USDm,
      balances.USDC,
      balances.USDT,
      balances.isLoading,
      balances.isError,
      sponsorFallback,
    ],
  );

  /**
   * Register the run as in-flight for the whole attempt, including the time
   * the wallet drawer is open. `PendingClaimPrompt` consults this so a focus
   * event mid-approval cannot offer the player the same run a second time.
   */
  const claim = useCallback(
    async (
      runId: string,
      opts: { stopOnCap?: boolean; pay?: CapPay | null } = {},
    ): Promise<ClaimOutcome> => {
      // The relayer's tx for this run was still confirming a moment ago,
      // maybe before a reload: claiming again now could make the player pay
      // for blocks the relayer is minting.
      // The server is asked first: a failed relayer tx must not hold the
      // claim for 10 minutes.
      if (await confirmingStillHolds(runId, chainKey, runTokenHeaders(runId))) {
        track("run_claim_confirming", { had_badges: false, trigger: "remembered" });
        return "confirming";
      }
      markRunClaiming(runId);
      try {
        lastCap.current = null;
        forcedFee.current = opts.pay ? { adapter: opts.pay.adapter } : null;
        const outcome = await submit(runId, opts.stopOnCap === true);
        // Settled one way or another: nothing left to remember.
        if (outcome !== "confirming") clearRunConfirming(runId);
        return outcome;
      } finally {
        forcedFee.current = null;
        clearRunClaiming(runId);
      }
    },
    [submit, chainKey],
  );

  /** The server's times from the last "capped" answer (B030). */
  const capInfo = useCallback(() => lastCap.current, []);

  // Whether this player could send the claim themselves and pay the network
  // fee: past the daily free cap that is the only way to get the blocks
  // on-chain before the backlog does it (B030, same checks as badges B107).
  const feeChain = getChain(chainKey);
  const playerPays =
    !!walletClient &&
    !!address &&
    !!hexesAddress(chainKey) &&
    !balances.isLoading &&
    !balances.isError &&
    !playerHasNoFeeBalance(
      feeChain.feeCurrencies.length,
      heldFeeAdaptersForWallet(feeChain.feeCurrencies, balances).length,
      balances,
    );

  // What recording a run past the daily free limit costs this wallet, and
  // in which token; null when nothing it holds covers the fee (owner,
  // 2026-12-27). Unlike playerPays this counts CELO, so CELO-only players
  // and wallets that cannot pay gas in a token still get the button.
  const capPayFor = useCallback(
    (feeWei: bigint | null, rate: { numerator: bigint; denominator: bigint } | null) => {
      if (feeWei === null || !walletClient || !address || !hexesAddress(chainKey)) return null;
      if (balances.isLoading || balances.isError) return null;
      return pickCapPay({
        feeWei,
        rate,
        held: heldFeeAdaptersForWallet(getChain(chainKey).feeCurrencies, balances),
        balances,
        celo: balances.celo,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- same memoized balance fields as submit
    [
      walletClient,
      address,
      chainKey,
      balances.USDm,
      balances.USDC,
      balances.USDT,
      balances.celo,
      balances.isLoading,
      balances.isError,
    ],
  );

  return { claim, capInfo, playerPays, capPayFor };
}
