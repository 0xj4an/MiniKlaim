"use client";

import {
  fetchWithRetry,
  isNetworkError,
  isSponsorInProgress,
} from "@/lib/client/netRetry";
import * as Sentry from "@sentry/nextjs";
import { useCallback } from "react";
import { encodeFunctionData, type Hex } from "viem";
import { useWalletClient } from "wagmi";
import { track } from "@/lib/analytics";
import { reportIssue } from "@/lib/client/sentryReport";
import { createLogger } from "@/lib/logger";
import { withAttribution } from "@/lib/onchain/attribution";
import { getChain } from "@/lib/onchain/chains";
import {
  heldFeeAdaptersForWallet,
  walletPaysGasInToken,
} from "@/lib/wallet/feeSupport";
import {
  CLAIM_ROUTER_ABI,
  claimRouterAddress,
} from "@/lib/onchain/claimRouterAbi";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import {
  clearRunClaiming,
  dropBadgeClaims,
  markBadgeClaimSubmitted,
  markRunClaiming,
} from "@/lib/wallet/claimInFlight";
import {
  clearRunConfirming,
  confirmingStillHolds,
  markRunConfirming,
} from "@/lib/wallet/claimConfirming";
import {
  errorText,
  isUnpayableFee,
  isUserRejection,
  isWalletInternalError,
  playerHasNoFeeBalance,
} from "@/lib/wallet/playerFee";
import {
  nativeOnlyHeaders,
  shortfallHeaders,
} from "@/lib/onchain/sponsorHeaders";
import {
  orderHeldByBalance,
  sendWithFeeFallback,
} from "@/lib/wallet/sendWithFees";
import { TOKENS } from "@/lib/tokens";
import { useBalances } from "@/lib/wallet/useBalances";
import { useClaimRun } from "@/lib/wallet/useClaimRun";
import { reportDeclined, runTokenHeaders } from "@/lib/wallet/runTokens";
import { waitForClaimSettled } from "@/lib/wallet/claimSettled";
import { fetchVoucherPatiently } from "@/lib/wallet/voucherWait";
import {
  sponsorDeferred,
  sponsorHeld,
  sponsorRefusalFor,
  sponsorWantsPlayerToPay,
} from "@/lib/wallet/sponsorOutcome";

const log = createLogger("wallet:claimAll");

function reasonOf(e: unknown): string {
  return errorText(e).slice(0, 200);
}

/**
 * `deferred`: over today's sponsor ceiling the server keeps the claim and
 * mints it later (B071). The blocks are the player's; nothing to retry.
 * `confirming`: the relayer's tx is sent but was not mined within the wait
 * (B084). The server records it when the receipt lands; not an error.
 */
export type ClaimAllOutcome =
  | "claimed"
  | "sponsored"
  | "deferred"
  /** On a Trust and Safety hold (B073): nothing minted, no copy for it. */
  | "held"
  | "confirming"
  | "nothing"
  /**
   * Past today's free limit (429 daily_cap). Nothing was sent and the
   * wallet did not open: the limit card offers the player's own paid record
   * with its price, on their tap (owner, 2026-12-27).
   */
  | "capped"
  | "failed";

type Voucher = {
  h3Ids: string[];
  badgeIds: string[];
  nonce: string;
  signature: Hex;
  contract: `0x${string}`;
  chainId: number;
};

/**
 * Settle a finished run in ONE wallet approval via MiniKlaimClaimRouter: the
 * run's hexes and any badges just unlocked, in a single `claimAll` tx.
 *
 * MiniPay's provider is plain EIP-1193 with no EIP-5792, so a wallet cannot
 * bundle calls; one approval means one transaction, which is what the router
 * provides. MiniPay's listing review asked for that single approval and
 * rejected both multiple prompts and a fully sponsored (zero-popup) finish.
 * Chains without a deployed router fall back to the original two-tx flow.
 * The player pays the network fee. When their tx cannot go through the client
 * asks the relayer, and the server decides: it refuses players who can pay
 * and caps each wallet per day. A declined signature is reported and never
 * sponsored, not even by the retry cron.
 */
type ClaimPhases = {
  /** The last step the claim got to. */
  reached: "voucher" | "sponsor" | "wallet" | "submitted";
  voucher_ms: number;
  sponsor_ms: number;
  wallet_ms: number;
};

export function useClaimAll(address: `0x${string}` | null, enabled: boolean) {
  const { data: walletClient } = useWalletClient();
  const chainKey = useActiveChainKey();
  const balances = useBalances(address, enabled);
  const { claim: legacyClaim } = useClaimRun(address, enabled);

  const sponsorFallback = useCallback(
    async (
      runId: string,
      addr: string,
      hadBadges: boolean,
      trigger: string,
    ): Promise<ClaimAllOutcome | "badges_failed" | "refused" | "player-pays"> => {
      // Before an error is shown, ask the server whether the relayer's tx
      // landed anyway (B081): it can be mined while this request dies.
      const settle = async (why: string) => {
        const w = await waitForClaimSettled(runId, chainKey, runTokenHeaders(runId));
        log.info("sponsor answer lost; claim status read", { runId, why, ...w });
        track("run_claim_settle_checked", {
          why,
          result: w.result,
          waited_ms: w.waitedMs,
        });
        return w.result;
      };
      try {
        let res: Response;
        let settled: "landed" | "deferred" | null = null;
        try {
          res = await fetchWithRetry(
            `/api/runs/${runId}/sponsor-mint?chain=${chainKey}`,
            {
              method: "POST",
              headers: {
                ...runTokenHeaders(runId),
                ...shortfallHeaders(
                  trigger === "no_balance" ||
                    trigger === "fee_shortfall" ||
                    trigger === "tx_error",
                ),
                ...nativeOnlyHeaders(!walletPaysGasInToken()),
              },
            },
          );
        } catch (e) {
          if (!isNetworkError(e)) throw e;
          const got = await settle("offline");
          if (got === "unknown") throw e;
          settled = got;
          res = new Response(null, { status: 200 });
        }
        // 202: the relayer's tx is out but not mined yet. 502/504 after the
        // retries: the proxy gave up while the server may still be minting.
        if (!settled && (res.status === 202 || res.status === 502 || res.status === 504)) {
          const got = await settle(`http_${res.status}`);
          if (got === "unknown" && res.status === 202) {
            // The tx is out and the server keeps watching it: the player is
            // told it is still confirming, not that the claim failed (B084).
            log.warn("sponsored claim still confirming", { runId });
            track("run_claim_confirming", { had_badges: hadBadges, trigger });
            markRunConfirming(runId);
            return "confirming";
          }
          if (got === "unknown") {
            log.error("sponsored claim did not settle", { runId, status: res.status });
            track("run_claim_failed", { trigger: `sponsor_unsettled_${res.status}` });
            reportIssue("run sponsor mint did not settle", {
              level: "warning",
              tags: { claim: "sponsor" },
              fingerprint: ["run-sponsor-unsettled"],
              extra: { runId, status: res.status },
            });
            return "failed";
          }
          settled = got;
        }
        if (!settled && (await isSponsorInProgress(res))) {
          // A retry reached the server while the first call is still minting.
          log.info("sponsor already in progress", { runId });
          track("run_claim_sponsored", { had_badges: hadBadges, trigger });
          return "sponsored";
        }
        if (!settled && res.status === 429) {
          const body = (await res
            .clone()
            .json()
            .catch(() => ({}))) as { reason?: string };
          if (body.reason === "daily_cap") {
            // Not a hand-over to the wallet any more: opening it here asked
            // for a fee with no price on screen, and a player with no balance
            // got "could not claim" (flow review, 2026-12-27).
            log.info("past today's free limit; limit card offers the rest", { runId });
            // Not run_claim_player_pays (nobody paid), and not run_claim_capped,
            // which the limit card sends for this same run when it shows.
            track("run_finish_capped", { had_badges: hadBadges });
            return "capped";
          }
        }
        if (!settled && sponsorWantsPlayerToPay(res.status)) {
          // The claim is asked of the relayer first, so this is a hand-over,
          // not a fault: the relayer is below its claim floor and the player
          // can pay, or this wallet is past today's allowance, or the relayer
          // tx failed. The player's own tx is still a good outcome.
          const body = (await res.json().catch(() => ({}))) as {
            reason?: string;
          };
          log.info("sponsor hands the claim to the player", {
            runId,
            status: res.status,
            reason: body.reason,
          });
          track("run_claim_player_pays", {
            reason: body.reason ?? String(res.status),
          });
          return "player-pays";
        }
        const refusal = settled ? null : sponsorRefusalFor(res.status);
        if (refusal) {
          // The server decided: the player can pay their own fee, this wallet
          // used today's allowance, or this client does not hold the run
          // token. Not an error on our side.
          const body = (await res.json().catch(() => ({}))) as {
            reason?: string;
          };
          log.warn("sponsor refused", {
            runId,
            status: res.status,
            reason: body.reason,
          });
          track("run_claim_failed", {
            trigger: `sponsor_refused:${body.reason ?? res.status}`,
          });
          return refusal;
        }
        if (!res.ok) {
          let detail = "";
          try {
            const body = (await res.json()) as { reason?: unknown };
            if (typeof body.reason === "string")
              detail = body.reason.slice(0, 120);
          } catch {
            detail = "";
          }
          log.error("sponsor fallback failed", {
            runId,
            status: res.status,
            detail,
          });
          track("run_claim_failed", {
            trigger: detail
              ? `sponsor_http_${res.status}:${detail}`
              : `sponsor_http_${res.status}`,
          });
          reportIssue("run sponsor mint failed", {
            level: "warning",
            tags: { claim: "sponsor" },
            fingerprint: ["run-sponsor-mint-failed"],
            extra: { runId, status: res.status, reason: detail },
          });
          return "failed";
        }
        const body: unknown = settled
          ? null
          : await res
              .clone()
              .json()
              .catch(() => null);
        // A Trust and Safety hold (B073) answers deferred too: the same
        // calm end, but the summary says nothing about tomorrow.
        const held = !settled && sponsorHeld(body);
        const deferred = settled === "deferred" || (!settled && sponsorDeferred(body));
        if (deferred) {
          log.info(held ? "sponsor claim held" : "sponsor claim deferred to the backlog", { runId });
          track("claim_deferred", held ? { path: "router", trigger, held: true } : { path: "router", trigger });
        }
        if (hadBadges) {
          const bRes = await fetchWithRetry(
            `/api/users/${addr.toLowerCase()}/badges/sponsor-mint?chain=${chainKey}&runId=${runId}`,
            {
              method: "POST",
              headers: {
                ...runTokenHeaders(runId),
                ...shortfallHeaders(
                  trigger === "no_balance" ||
                    trigger === "fee_shortfall" ||
                    trigger === "tx_error",
                ),
                ...nativeOnlyHeaders(!walletPaysGasInToken()),
              },
            },
          );
          if (!bRes.ok) {
            log.warn("sponsored badge mint failed", {
              runId,
              status: bRes.status,
            });
            // 402/429 are refusals (can pay, daily cap), not failures; the
            // badges stay claimable from the badge prompt.
            if (bRes.status !== 402 && bRes.status !== 429) {
              reportIssue("badge sponsor mint failed", {
                level: "warning",
                tags: { claim: "badge-sponsor" },
                fingerprint: ["badge-sponsor-mint-failed"],
                extra: { runId, status: bRes.status },
              });
            }
            // The day's shared badge budget is spent: counted apart from the
            // player's own cap. The badges stay claimable (free tomorrow, or
            // paid now from the badge prompt). The count is not known here.
            if (bRes.status === 429) {
              const refusal = (await bRes.json().catch(() => null)) as {
                reason?: string;
              } | null;
              if (refusal?.reason === "budget_cap")
                track("badge_claim_failed", {
                  count: 0,
                  reason: "budget_cap",
                  surface: "run_claim",
                });
            }
            if (deferred) return held ? "held" : "deferred";
            track("run_claim_sponsored", { had_badges: true, trigger });
            return "badges_failed";
          }
        }
        if (deferred) return held ? "held" : "deferred";
        log.info("sponsored combined claim done", { runId });
        track("run_claim_sponsored", { had_badges: hadBadges, trigger });
        return "sponsored";
      } catch (e) {
        log.error("sponsor fallback threw", {
          runId,
          message: reasonOf(e),
        });
        track("run_claim_failed", { trigger: `sponsor_threw:${reasonOf(e)}` });
        // Offline after three tries is the player's signal, not our bug. The
        // run stays pending and the claim prompt offers it again.
        if (isNetworkError(e)) {
          reportIssue("sponsor unreachable after retries", {
            level: "warning",
            tags: { claim: "sponsor", network: "offline" },
            fingerprint: ["sponsor-unreachable"],
            extra: { runId, message: reasonOf(e) },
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

  const claimOnce = useCallback(
    async (runId: string): Promise<ClaimAllOutcome> => {
      // Still confirming from a claim a moment ago, maybe before a reload or
      // on another screen: do not start a second one (B084 follow-up). The
      // server is asked first, so a failed relayer tx does not hold it.
      if (await confirmingStillHolds(runId, chainKey, runTokenHeaders(runId))) {
        track("run_claim_confirming", { had_badges: false, trigger: "remembered" });
        return "confirming";
      }
      const contract = claimRouterAddress(chainKey);
      if (!contract || !walletClient || !address) {
        // No router on this chain yet: the two-tx path is still correct, and it
        // does its own in-flight bookkeeping.
        log.info("no router/wallet; using two-tx path", { runId, chainKey });
        track("run_claim_started", { path: "two_tx" });
        const outcome = await legacyClaim(runId);
        if (outcome === "user-claimed") return "claimed";
        if (outcome === "sponsored") return "sponsored";
        if (outcome === "deferred") return "deferred";
        if (outcome === "held") return "held";
        if (outcome === "confirming") return "confirming";
        if (outcome === "no-hexes") return "nothing";
        return "failed";
      }

      markRunClaiming(runId);
      const attempt = Math.random().toString(36).slice(2, 10);
      track("run_claim_started", { path: "router", attempt });
      // Where the time goes between "Claim" and done (P150): the voucher,
      // the relayer's answer, and the wallet sheet. Sent once, at the end.
      const claimStart = Date.now();
      const phases: ClaimPhases = {
        reached: "voucher",
        voucher_ms: 0,
        sponsor_ms: 0,
        wallet_ms: 0,
      };
      try {
        let voucher: Voucher;
        let voucherStatus = 0;
        try {
          // The route answers 202 pending when it runs long (B084): ask
          // again for up to 45 s instead of giving up on a slow server.
          const wait = await fetchVoucherPatiently(
            `/api/runs/${runId}/claim-all/voucher?chain=${chainKey}`,
            { method: "POST" },
            fetchWithRetry,
            isNetworkError,
          );
          const res = wait.res;
          if (wait.tries > 1) {
            track("run_claim_voucher_waited", {
              tries: wait.tries,
              waited_ms: wait.waitedMs,
              status: res.status,
            });
          }
          if (res.status === 409) {
            log.info("nothing to settle for run", { runId });
            track("run_claim_nothing", {});
            return "nothing";
          }
          voucherStatus = res.status;
          // A 202 here is still pending after the whole wait: no voucher.
          if (!res.ok || res.status === 202)
            throw new Error(`voucher status ${res.status}`);
          voucher = (await res.json()) as Voucher;
          phases.voucher_ms = Date.now() - claimStart;
        } catch (e) {
          log.warn("claimAll voucher fetch failed", {
            runId,
            message: reasonOf(e),
          });
          track("run_claim_voucher_failed", {
            status: voucherStatus,
            reason: reasonOf(e),
          });
          return sponsorFallback(runId, address, true, "voucher_failed").then(
            (outcome) =>
              outcome === "badges_failed"
                ? "sponsored"
                : outcome === "refused" || outcome === "player-pays"
                  ? "failed"
                  : outcome,
          );
        }

        const badgeIds = voucher.badgeIds.map(Number);
        const chain = getChain(chainKey);
        const held = orderHeldByBalance(
          heldFeeAdaptersForWallet(chain.feeCurrencies, balances),
          (symbol) => {
            const bal = balances[symbol];
            return bal
              ? { value: bal.value, decimals: TOKENS[symbol].decimals }
              : null;
          },
        );
        const sponsorWithBadges = async (
          trigger: "no_balance" | "fee_shortfall" | "tx_error" | "free_claim",
        ): Promise<ClaimAllOutcome | "refused" | "player-pays"> => {
          if (badgeIds.length > 0) markBadgeClaimSubmitted(badgeIds);
          const outcome = await sponsorFallback(
            runId,
            address,
            badgeIds.length > 0,
            trigger,
          );
          if (
            (outcome === "failed" ||
              outcome === "badges_failed" ||
              // Still confirming: the badge sponsor call was never made, so
              // the badge prompt must keep offering them.
              outcome === "confirming" ||
              outcome === "refused" ||
              // Past the free limit: nothing was sent, the badges included.
              outcome === "capped" ||
              // A hand-over means nothing was claimed here: the player's own
              // tx is about to carry these badges, so leaving them marked as
              // submitted would silence the prompt for badges nobody minted.
              outcome === "player-pays") &&
            badgeIds.length > 0
          ) {
            dropBadgeClaims(badgeIds);
          }
          return outcome === "badges_failed" ? "sponsored" : outcome;
        };

        const minipay = walletPaysGasInToken();
        // The relayer first, so finishing a run costs the player nothing.
        // Until 4 Nov 2026 this was the other way round and every one of the
        // 585 claims measured over 7 days went through the player's wallet.
        // The server only pays while its balance is above the claim floor,
        // and hands the claim back otherwise, so this promise unwinds by
        // itself instead of breaking.
        phases.reached = "sponsor";
        const sponsorStart = Date.now();
        const free = await sponsorWithBadges("free_claim");
        phases.sponsor_ms = Date.now() - sponsorStart;
        if (free !== "player-pays") return free === "refused" ? "failed" : free;
        if (
          minipay &&
          playerHasNoFeeBalance(
            chain.feeCurrencies.length,
            held.length,
            balances,
          )
        ) {
          // Nothing in USDT, USDC, or USDm. The relayer pays. A CELO balance
          // does not open a signature sheet.
          log.info("no fee stablecoin; asking the relayer", { runId });
          const outcome = await sponsorWithBadges("no_balance");
          return outcome === "refused" || outcome === "player-pays"
            ? "failed"
            : outcome;
        }
        // One stablecoin, the largest balance. If it cannot cover the fee the
        // relayer pays. A dust token is not another sheet, and neither is CELO.
        const data = encodeFunctionData({
          abi: CLAIM_ROUTER_ABI,
          functionName: "claimAll",
          args: [
            voucher.h3Ids.map((h) => BigInt(h)),
            voucher.badgeIds.map((b) => BigInt(b)),
            BigInt(voucher.nonce),
            voucher.signature,
          ],
        });
        let lastError: unknown;
        phases.reached = "wallet";
        const walletStart = Date.now();
        try {
          const { result: txHash, fee } = await sendWithFeeFallback(
            minipay ? held.slice(0, 1) : held,
            (fee) =>
              walletClient.sendTransaction({
                to: contract,
                data: withAttribution(data),
                chain: chain.chain,
                account: address,
                kzg: undefined,
                ...(fee ? { feeCurrency: fee.adapter } : {}),
              }),
            (fee, next) =>
              log.warn("fee currency short, trying next", {
                runId,
                fee: fee?.symbol ?? "CELO",
                next: next?.symbol ?? "CELO",
              }),
            { native: !minipay },
          );
          phases.wallet_ms = Date.now() - walletStart;
          phases.reached = "submitted";
          log.info("claimAll submitted by player", {
            runId,
            chainKey,
            txHash,
            fee: fee?.symbol ?? "native",
            hexCount: voucher.h3Ids.length,
            badgeCount: badgeIds.length,
          });
          // These badges are now on-chain but unconfirmed, so the badge prompt
          // must not offer them again while the chain read still lags.
          track("run_claim_submitted", {
            hex_count: voucher.h3Ids.length,
            badge_count: badgeIds.length,
            tx_hash: txHash,
            fee_currency: !!fee,
          });
          markBadgeClaimSubmitted(badgeIds);
          if (voucher.h3Ids.length > 0) {
            await fetch(`/api/runs/${runId}/claimed?chain=${chainKey}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ txHash }),
            });
          }
          return "claimed";
        } catch (e) {
          lastError = e;
          phases.wallet_ms = Date.now() - walletStart;
        }
        if (isUserRejection(lastError)) {
          log.warn("player claimAll declined", {
            runId,
            message: reasonOf(lastError),
          });
          track("run_claim_rejected", {
            hex_count: voucher.h3Ids.length,
            badge_count: badgeIds.length,
            reason: reasonOf(lastError),
          });
          await reportDeclined(runId);
          return "failed";
        }
        if (isWalletInternalError(lastError)) {
          track("run_claim_wallet_error", { reason: reasonOf(lastError) });
        }
        log.warn("player claimAll failed; relayer mints", {
          runId,
          message: reasonOf(lastError),
        });
        const outcome = await sponsorWithBadges(
          isUnpayableFee(lastError) ? "fee_shortfall" : "tx_error",
        );
        return outcome === "refused" || outcome === "player-pays"
          ? "failed"
          : outcome;
      } finally {
        clearRunClaiming(runId);
        track("run_claim_phases", {
          ...phases,
          total_ms: Date.now() - claimStart,
          attempt,
        });
      }
    },
    // Individual balance fields are memoized in useBalances; listing them keeps
    // the callback stable across renders (the object itself is re-created).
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
      legacyClaim,
    ],
  );

  const claim = useCallback(
    async (runId: string): Promise<ClaimAllOutcome> => {
      const outcome = await claimOnce(runId);
      // Settled one way or another: nothing left to remember.
      if (outcome !== "confirming") clearRunConfirming(runId);
      return outcome;
    },
    [claimOnce],
  );

  return { claim };
}
