"use client";

import { useCallback, useRef, useState } from "react";
import { createPublicClient, http, keccak256, toBytes, type Hex } from "viem";
import { useWalletClient } from "wagmi";
import { track } from "@/lib/analytics";
import {
  errorText,
  isPermissionDenied,
  isUserRejection,
} from "@/lib/wallet/playerFee";
import { createLogger } from "@/lib/logger";
import { withAttribution } from "@/lib/onchain/attribution";
import { getChain } from "@/lib/onchain/chains";
import { heldFeeAdaptersForWallet } from "@/lib/wallet/feeSupport";
import { precheckLinkCode } from "@/lib/wallet/linkPrecheck";
import { sendWithFeeFallback } from "@/lib/wallet/sendWithFees";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import { useBalances } from "@/lib/wallet/useBalances";

const log = createLogger("wallet:linkRedeem");

/** How long to keep asking while the backend cannot see the receipt yet. */
const PENDING_RETRIES = 5;
const PENDING_DELAY_MS = 2000;

export type LinkRedeemState =
  "idle" | "sending" | "confirming" | "linked" | "error";

/**
 * Why the last redeem failed, so the screen says the right thing. Before
 * this every failure read "That code did not work", including a wallet that
 * refused the verification tx with a valid code (0xj4an, 3 Dec 2026:
 * MetaMask's Celo RPC returned an HTTP error, the code was fine).
 */
export type LinkRedeemError = "code" | "cancelled" | "wallet" | "same" | "busy";

/**
 * Redeem a link code from the current wallet by sending a 0-value tx to the
 * chain's link-verifier address with `keccak256(code)` as calldata. Backend
 * reads the tx receipt to derive the redeemer and links it to the code's
 * player. Works uniformly in MiniPay, Farcaster, Startale and browser wallets
 * (MiniPay does not support `personal_sign` but supports sending txs).
 *
 * Gas is paid via USDm fee abstraction on Celo when the player holds USDm;
 * otherwise the wallet pays in the native currency.
 */
export function useLinkRedeem(address: `0x${string}` | null) {
  const { data: walletClient } = useWalletClient();
  const chainKey = useActiveChainKey();
  const balances = useBalances(address, !!address);
  const [state, setState] = useState<LinkRedeemState>("idle");
  const [error, setError] = useState<LinkRedeemError>("code");
  // The verification tx already sent for a code whose redeem did not finish
  // (429, still pending, network). A retry with the same code posts this tx
  // again instead of asking the wallet for a second one, so a player who
  // already sent it is never charged twice (Reviewer on #696).
  const sentTx = useRef<{ code: string; chainKey: string; txHash: Hex } | null>(
    null,
  );

  const redeem = useCallback(
    async (rawCode: string): Promise<boolean> => {
      const code = rawCode.trim().toUpperCase();
      if (!code || !walletClient || !address) {
        setError(code ? "wallet" : "code");
        setState("error");
        return false;
      }
      const chain = getChain(chainKey);
      const codeHash = keccak256(toBytes(code));
      const held = heldFeeAdaptersForWallet(chain.feeCurrencies, balances);

      track("link_redeem_started", { chain: chainKey });

      const reuse =
        sentTx.current &&
        sentTx.current.code === code &&
        sentTx.current.chainKey === chainKey
          ? sentTx.current.txHash
          : null;

      setState("sending");
      const check = reuse
        ? ({ kind: "ok" } as const)
        : await precheckLinkCode(chainKey, code, address);
      if (check.kind === "blocked") {
        log.info("link code refused before tx", { status: check.status });
        track("link_redeem_failed", {
          reason: "precheck",
          status: check.status,
        });
        setError(check.error);
        setState("error");
        return false;
      }
      if (check.kind === "skipped") {
        log.warn("link precheck unavailable, sending tx anyway", {
          status: check.status,
        });
      }

      let txHash: Hex;
      try {
        if (reuse) {
          txHash = reuse;
          log.info("link retry with the tx already sent", { chainKey, txHash });
        } else {
          ({ result: txHash } = await sendWithFeeFallback(held, (fee) =>
            walletClient.sendTransaction({
              account: address,
              to: chain.linkVerifier,
              value: 0n,
              data: withAttribution(codeHash),
              chain: chain.chain,
              kzg: undefined,
              ...(fee ? { feeCurrency: fee.adapter } : {}),
            }),
          ));
          log.info("link tx submitted", { chainKey, txHash });
          sentTx.current = { code, chainKey, txHash };
        }
      } catch (e) {
        log.warn("link tx rejected", {
          message: e instanceof Error ? e.message : String(e),
        });
        // Split what used to be one bucket. Yesterday's numbers said 30 of 30
        // redeems failed here and gave no way to tell a player who tapped
        // cancel from a wallet that refused the send, which are different
        // problems: one is the prompt being alarming, the other is MiniPay
        // declining a 0-value tx carrying calldata to an address with no
        // contract code. Guessing between them is how P67 went wrong, so
        // measure instead.
        const code =
          e && typeof e === "object" && "code" in e
            ? String((e as { code?: unknown }).code)
            : undefined;
        setError(isUserRejection(e) ? "cancelled" : "wallet");
        track("link_redeem_failed", {
          reason: isUserRejection(e)
            ? "user_cancelled"
            : isPermissionDenied(e)
              ? "permission_denied"
              : "wallet",
          message: errorText(e).slice(0, 400),
          ...(code ? { code } : {}),
        });
        setState("error");
        return false;
      }

      setState("confirming");
      try {
        const pub = createPublicClient({
          chain: chain.chain,
          transport: http(),
        });
        await pub.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
      } catch (e) {
        log.warn("wait for receipt failed", {
          txHash,
          message: e instanceof Error ? e.message : String(e),
        });
        // Fall through: backend polling may still succeed once the receipt
        // propagates. Post anyway and let the backend decide.
      }

      try {
        // 202 means the backend cannot see the receipt yet, which `res.ok`
        // reports as success: the player was told "linked" while nothing had
        // been linked. Retry a few times instead, then give up honestly.
        for (let attempt = 0; attempt < PENDING_RETRIES; attempt++) {
          const res = await fetch(`/api/link/redeem?chain=${chainKey}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code, txHash }),
          });
          if (res.status === 202) {
            log.info("redeem pending, tx not visible yet", { txHash, attempt });
            await new Promise((r) => setTimeout(r, PENDING_DELAY_MS));
            continue;
          }
          if (res.ok) {
            sentTx.current = null;
            track("wallet_linked", { linked_chain_id: chain.chain.id });
            setState("linked");
            return true;
          }
          log.warn("redeem POST failed", {
            status: res.status,
            txHash,
          });
          if (res.status === 429) {
            // Too many tries right now, not a bad code: the tx is kept and
            // the next tap on Link posts it again.
            track("link_redeem_failed", {
              reason: "rate_limited",
              status: 429,
            });
            setError("busy");
            setState("error");
            return false;
          }
          track("link_redeem_failed", {
            reason: "rejected",
            status: res.status,
          });
          // A definite answer on this tx: a retry must start over.
          if (res.status < 500) sentTx.current = null;
          setError(
            res.status === 409 ? "same" : res.status >= 500 ? "wallet" : "code",
          );
          setState("error");
          return false;
        }
        log.warn("redeem still pending after retries", { txHash });
        track("link_redeem_failed", { reason: "pending" });
        setError("wallet");
        setState("error");
        return false;
      } catch (e) {
        log.warn("redeem POST threw", {
          txHash,
          message: e instanceof Error ? e.message : String(e),
        });
        track("link_redeem_failed", { reason: "threw" });
        setError("wallet");
        setState("error");
        return false;
      }
    },
    // Individual balance fields are memoized in useBalances; listing them
    // keeps the callback stable (the whole `balances` object is re-created
    // every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      walletClient,
      address,
      chainKey,
      balances.USDm,
      balances.USDC,
      balances.USDT,
    ],
  );

  return { redeem, state, error };
}
