"use client";

import { useCallback, useState } from "react";
import { createPublicClient, http, type Hex } from "viem";
import { useWalletClient } from "wagmi";
import { track } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import { withAttribution } from "@/lib/onchain/attribution";
import { getChain } from "@/lib/onchain/chains";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import { heldFeeAdaptersForWallet } from "@/lib/wallet/feeSupport";
import { saveOwnerKey } from "@/lib/wallet/ownerKey";
import {
  errorText,
  isPermissionDenied,
  isUserRejection,
} from "@/lib/wallet/playerFee";
import { newRekeySecret, sha256Hex } from "@/lib/wallet/rekeySecret";
import { sendWithFeeFallback } from "@/lib/wallet/sendWithFees";
import { useBalances } from "@/lib/wallet/useBalances";

const log = createLogger("wallet:provePhone");

/** Same patience as the link redeem while the server cannot see the tx. */
const PENDING_RETRIES = 5;
const PENDING_DELAY_MS = 2000;

export type ProvePhoneState =
  | "idle"
  | "sending"
  | "confirming"
  | "proven"
  | "error";

/**
 * Why the last try failed, for the message:
 * - cancelled: the player closed the wallet prompt.
 * - wallet: the wallet would not send, or the server could not read the tx.
 * - expired: the 10 minute challenge ran out; a new try starts over.
 * - limit: more than 3 re-keys today, or asking too fast.
 * - failed: anything else the server refused.
 */
export type ProvePhoneError =
  | "cancelled"
  | "wallet"
  | "expired"
  | "limit"
  | "failed";

type Challenge = {
  challengeId: string;
  payload: Hex;
  verifier: `0x${string}`;
  chainId: number;
  expiresAt: string;
};

/**
 * "Prove this phone" (B063c): a phone that lost its owner key, or whose key
 * was replaced on another phone, earns a new one by sending a 0-value tx from
 * the wallet. 1) secret in memory, its sha256 to /owner-key/challenge;
 * 2) 0-value tx to the verifier carrying the challenge payload, sent like the
 * link redeem; 3) {challengeId, secret, txHash} to /owner-key/rekey, and the
 * returned key is saved like any other owner key.
 */
export function useProvePhone(address: `0x${string}` | null) {
  const { data: walletClient } = useWalletClient();
  const chainKey = useActiveChainKey();
  const balances = useBalances(address, !!address);
  const [state, setState] = useState<ProvePhoneState>("idle");
  const [error, setError] = useState<ProvePhoneError>("failed");

  const fail = useCallback(
    (why: ProvePhoneError, reason: string, status?: number) => {
      track("owner_key_rekey_failed", {
        reason,
        ...(status !== undefined ? { status } : {}),
      });
      setError(why);
      setState("error");
      return false;
    },
    [],
  );

  const prove = useCallback(async (): Promise<boolean> => {
    if (!walletClient || !address) return fail("wallet", "no_wallet");
    const lower = address.toLowerCase();
    const chain = getChain(chainKey);
    const held = heldFeeAdaptersForWallet(chain.feeCurrencies, balances);
    track("owner_key_rekey_started", { chain: chainKey });
    setState("sending");

    let secret: string;
    let challenge: Challenge;
    try {
      secret = newRekeySecret();
      const res = await fetch(
        `/api/users/${lower}/owner-key/challenge?chain=${chainKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secretHash: await sha256Hex(secret) }),
        },
      );
      if (!res.ok) {
        log.warn("rekey challenge refused", { status: res.status });
        return fail(
          res.status === 429 ? "limit" : "failed",
          "challenge",
          res.status,
        );
      }
      challenge = (await res.json()) as Challenge;
    } catch (e) {
      log.warn("rekey challenge threw", { message: errorText(e) });
      return fail("wallet", "threw");
    }

    let txHash: Hex;
    try {
      ({ result: txHash } = await sendWithFeeFallback(held, (fee) =>
        walletClient.sendTransaction({
          account: address,
          to: challenge.verifier,
          value: 0n,
          data: withAttribution(challenge.payload),
          chain: chain.chain,
          kzg: undefined,
          ...(fee ? { feeCurrency: fee.adapter } : {}),
        }),
      ));
      log.info("rekey tx submitted", { chainKey, txHash });
    } catch (e) {
      log.warn("rekey tx not sent", { message: errorText(e) });
      return fail(
        isUserRejection(e) ? "cancelled" : "wallet",
        isUserRejection(e)
          ? "user_cancelled"
          : isPermissionDenied(e)
            ? "permission_denied"
            : "wallet",
      );
    }

    setState("confirming");
    try {
      const pub = createPublicClient({ chain: chain.chain, transport: http() });
      await pub.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
    } catch (e) {
      // The server reads the receipt itself and answers 202 until it can.
      log.warn("rekey receipt wait failed", { txHash, message: errorText(e) });
    }

    try {
      for (let attempt = 0; attempt < PENDING_RETRIES; attempt++) {
        const res = await fetch(
          `/api/users/${lower}/owner-key/rekey?chain=${chainKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              challengeId: challenge.challengeId,
              secret,
              txHash,
            }),
          },
        );
        if (res.status === 202) {
          await new Promise((r) => setTimeout(r, PENDING_DELAY_MS));
          continue;
        }
        if (res.ok) {
          const data = (await res.json()) as { key?: string; hadKey?: boolean };
          if (!data.key) return fail("failed", "rejected", res.status);
          saveOwnerKey(lower, data.key);
          track("owner_key_rekeyed", {
            had_key: !!data.hadKey,
            chain: chainKey,
          });
          setState("proven");
          return true;
        }
        log.warn("rekey refused", { status: res.status, txHash });
        return fail(
          res.status === 410
            ? "expired"
            : res.status === 429
              ? "limit"
              : res.status >= 500
                ? "wallet"
                : "failed",
          "rejected",
          res.status,
        );
      }
      return fail("wallet", "pending");
    } catch (e) {
      log.warn("rekey POST threw", { txHash, message: errorText(e) });
      return fail("wallet", "threw");
    }
    // Individual balance fields are memoized in useBalances; listing them
    // keeps the callback stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    walletClient,
    address,
    chainKey,
    balances.USDm,
    balances.USDC,
    balances.USDT,
    fail,
  ]);

  return { prove, state, error };
}
