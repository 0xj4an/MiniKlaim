"use client";

import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData, type Address, type Hex } from "viem";
import { useWalletClient } from "wagmi";
import { track } from "@/lib/analytics";
import { reportIssue } from "@/lib/client/sentryReport";
import { createLogger } from "@/lib/logger";
import { withAttribution } from "@/lib/onchain/attribution";
import { getChain } from "@/lib/onchain/chains";
import { heldFeeAdaptersForWallet, walletPaysGasInToken } from "@/lib/wallet/feeSupport";
import { nativeOnlyHeaders } from "@/lib/onchain/sponsorHeaders";
import { latestRunTokenFor, RUN_TOKEN_HEADER } from "@/lib/wallet/runTokens";
import {
  HEXES_MINT_TOKENS_ABI,
  HEXES_MINT_TOKENS_V4_ABI,
  MINT_VOUCHER_CLIENT_VERSION,
} from "@/lib/onchain/hexesAbi";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import {
  affordableCount,
  cannotPayAnyBatch,
  mintFailureFingerprint,
  mintFailureKind,
  mintFailureTitle,
  shouldReportMintFailure,
} from "@/lib/wallet/mintFailure";
import { errorText, isUserRejection, playerHasNoFeeBalance } from "@/lib/wallet/playerFee";
import { sendWithFeeFallback } from "@/lib/wallet/sendWithFees";
import { useBalances } from "@/lib/wallet/useBalances";

const log = createLogger("wallet:mintTokens");

export type MintQuote = { count: number; usd: number | null };

/** One wallet's blocks by where they stand on the chain. */
export type WalletTokens = {
  address: string;
  recorded: number;
  tokens: number;
  unrecorded: number;
};

export type TokenStatus = {
  enabled: boolean;
  recorded: number;
  tokens: number;
  /** Captured in a run that is not claimed yet. Absent on old servers. */
  unrecorded?: number;
  /** The player's other linked wallets. Absent on old servers. */
  others?: WalletTokens[];
  maxPerTx: number;
  nextBatch: number;
  /** The smaller batch offered beside the whole lot, when there is one. */
  smallBatch: number | null;
  /** What each offered batch costs the player, in dollars. */
  quotes: MintQuote[];
  /**
   * Hexes v4 (stolen-block NFTs move on convert). Null or absent while the
   * flag is off: then the screen is the same as before.
   */
  steal?: StealCounts | null;
  /** Free NFTs left today for a player who cannot pay. Absent on old servers. */
  sponsor?: { available: boolean; freeToday: number };
  /**
   * What finishing the whole pile takes, not just the next tap. A player with
   * a big run had no way of knowing that minting is one signature per batch,
   * so the second wallet prompt read as a bug.
   */
  plan: {
    signatures: number;
    batches: number[];
    /** Dollars for every batch together. Null for a single signature. */
    usd: number | null;
  };
};

/** GET tokens `steal` (Hexes v4). */
export type StealCounts = {
  /** Days a player must hold a block before its NFT moves to them. */
  holdDays: number;
  /** Moving stolen NFTs is paused (server NFT_STEAL_MOVES off). Absent on old servers. */
  movesPaused?: boolean;
  /** This wallet's blocks whose NFT is elsewhere and can move here now. */
  ready: number;
  /** Same, still inside the wait. */
  waiting: number;
  /** When the first waiting one is ready (ISO), or null. */
  nextReadyAt: string | null;
  /** NFTs in this wallet of blocks the player lost. */
  lostHeld: number;
};

type Voucher = {
  /** 4: sign with the v4 overload (holders). Absent: the v2 form. */
  version?: 4;
  holders?: Address[];
  h3Ids: string[];
  nonce: string;
  deadline: string;
  signature: Hex;
  contract: Address;
};

export type MintTokensState =
  | "idle"
  | "fetching-voucher"
  | "sending"
  | "confirming"
  | "done"
  | "rejected"
  | "no_fee"
  | "refused"
  /** The server wants a newer app for this convert (Hexes v4). */
  | "outdated"
  /** Only stolen blocks are left and moving their NFTs is paused. */
  | "paused"
  | "error";

/**
 * "Mint your blocks as NFTs" in the profile. Runs settle as on-chain records
 * (Hexes v2); this turns up to `maxPerTx` recorded blocks into ERC-721 tokens
 * per tap, one wallet approval each, paid by the player.
 */
export function useMintTokens(address: Address | null) {
  const { data: walletClient } = useWalletClient();
  const chainKey = useActiveChainKey();
  const balances = useBalances(address, !!address);
  const [status, setStatus] = useState<TokenStatus | null>(null);
  const [state, setState] = useState<MintTokensState>("idle");
  const [lastMinted, setLastMinted] = useState(0);
  /** After a no_fee: the batch the balance does cover, when the node said. */
  const [affordable, setAffordable] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    void fetch(`/api/users/${address}/tokens?chain=${chainKey}`)
      .then((r) => (r.ok ? (r.json() as Promise<TokenStatus>) : null))
      .then((s) => {
        if (!cancelled) setStatus(s);
      })
      .catch(() => {
        if (!cancelled) setStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [address, chainKey, refresh]);

  /** `limit` mints a slice instead of everything; the fee grows with it. */
  const mint = useCallback(
    async (limit?: number) => {
      if (!walletClient || !address) return;
      setAffordable(null);
      setState("fetching-voucher");
      let voucher: Voucher;
      try {
        const res = await fetch(
          `/api/users/${address}/tokens/voucher?chain=${chainKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            // This client can send the v4 overload, so the server may sign
            // a v4 voucher (an older open app gets v2 or a 409).
            body: JSON.stringify({
              voucherVersion: MINT_VOUCHER_CLIENT_VERSION,
              ...(limit ? { limit } : {}),
            }),
          },
        );
        if (res.status === 409) {
          const why = (await res.json().catch(() => ({}))) as {
            reason?: string;
          };
          if (why.reason === "client_update") {
            track("nft_mint_failed", { reason: "client_update" });
            setState("outdated");
            return;
          }
          if (why.reason === "moves_paused") {
            track("nft_mint_failed", { reason: "moves_paused" });
            setState("paused");
            return;
          }
          setState("idle");
          setRefresh((n) => n + 1);
          return;
        }
        if (!res.ok) throw new Error(`voucher status ${res.status}`);
        voucher = (await res.json()) as Voucher;
      } catch (e) {
        log.warn("mint voucher failed", {
          message: e instanceof Error ? e.message : String(e),
        });
        track("nft_mint_failed", { reason: "voucher" });
        setState("error");
        return;
      }

      track("nft_mint_started", { count: voucher.h3Ids.length });
      setState("sending");
      let txHash: Hex;
      try {
        const chain = getChain(chainKey);
        const held = heldFeeAdaptersForWallet(chain.feeCurrencies, balances);
        const ids = voucher.h3Ids.map((h) => BigInt(h));
        // A v4 voucher only verifies against the v4 overload, and a v2 one
        // only against the v2 form: follow the server's `version`.
        const data =
          voucher.version === 4 && voucher.holders
            ? encodeFunctionData({
                abi: HEXES_MINT_TOKENS_V4_ABI,
                functionName: "mintTokens",
                args: [
                  ids,
                  voucher.holders,
                  BigInt(voucher.nonce),
                  BigInt(voucher.deadline),
                  voucher.signature,
                ],
              })
            : encodeFunctionData({
                abi: HEXES_MINT_TOKENS_ABI,
                functionName: "mintTokens",
                args: [
                  ids,
                  BigInt(voucher.nonce),
                  BigInt(voucher.deadline),
                  voucher.signature,
                ],
              });
        ({ result: txHash } = await sendWithFeeFallback(held, (fee) =>
          walletClient.sendTransaction({
            to: voucher.contract,
            data: withAttribution(data),
            chain: chain.chain,
            account: address,
            kzg: undefined,
            ...(fee ? { feeCurrency: fee.adapter } : {}),
          }),
        ));
      } catch (e) {
        if (isUserRejection(e)) {
          track("nft_mint_failed", { reason: "rejected" });
          setState("rejected");
          return;
        }
        // Keep the wallet's own message: "tx" alone left 32 failures on 20-21
        // Oct undiagnosable.
        const full = errorText(e);
        const message = full.slice(0, 200);
        const kind = mintFailureKind(e);
        if (kind === "no_fee") {
          setAffordable(affordableCount(full, voucher.h3Ids.length));
        }
        log.warn("mintTokens tx failed", { kind, message });
        track("nft_mint_failed", {
          reason: kind,
          message,
          count: voucher.h3Ids.length,
        });
        // `no_fee` is the player not having the fee, not a fault: the amount is
        // shown on the button before they tap, the screen says the balance is
        // short, and PostHog counts it. Paging on it is the same mistake as
        // reporting a refused run token as a failed mint (MINIKLAIM-N, 27 Oct),
        // which buried the real failures. Of 14 days of nft_mint_failed, 69 are
        // `tx` and all of them predate #127; the last three days are 8 no_fee,
        // 3 wallet_internal and 2 rejected, so what Sentry has been showing
        // since is noise.
        // Fingerprint on the kind, not on the message. The tag alone did
        // not group, so every non-no_fee failure piled into one issue titled
        // `Module.T` (MINIKLAIM-1G): three unrelated faults counted as one,
        // which is what made the rate meaningless. The message stays in
        // `extra`, where it explains an event without splitting the issue.
        if (shouldReportMintFailure(kind))
          reportIssue(mintFailureTitle(kind), {
            level: "warning",
            tags: { claim: "nft-mint", kind },
            fingerprint: mintFailureFingerprint(kind),
            extra: { message, count: voucher.h3Ids.length },
          });
        setState(
          kind === "no_fee"
            ? "no_fee"
            : kind === "permission_denied"
              ? "refused"
              : "error",
        );
        return;
      }

      setState("confirming");
      try {
        const res = await fetch(
          `/api/users/${address}/tokens/confirm?chain=${chainKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ txHash }),
          },
        );
        const body = (await res.json().catch(() => ({}))) as {
          minted?: number;
        };
        setLastMinted(body.minted ?? voucher.h3Ids.length);
        track("nft_mint_confirmed", {
          count: body.minted ?? 0,
          tx_hash: txHash,
        });
      } catch {
        // The tx is on-chain; the next voucher re-checks ownerOf and catches up.
        setLastMinted(voucher.h3Ids.length);
      }
      setState("done");
      setRefresh((n) => n + 1);
    },
    // The individual `balances.<sym>` values are memoized inside useBalances,
    // so listing them keeps the callback stable across renders. Depending on
    // `balances` itself (a new object every render) would rebuild the callback
    // on every render. The directive has to sit on the line before the array,
    // not inside the body: placed there it disabled nothing and the rule was
    // reporting a missing `balances` dependency unnoticed.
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

  /**
   * Relayer-paid mint for a player with no balance to pay the fee, up to the
   * free NFTs left today. The server checks both again: it refuses (402) a
   * player who can pay, and then this falls back to the paid mint.
   */
  const mintFree = useCallback(async () => {
    if (!address) return;
    const proof = latestRunTokenFor(address);
    if (!proof) {
      // The server only sponsors the client that played one of this wallet's runs.
      // Counted: 7 days to 2026-12-11 had 53 no_fee from 16 players and only 8
      // sponsored mints, and this exit left no trace to tell the two apart.
      track("nft_mint_failed", { reason: "no_run_token" });
      setState("no_fee");
      return;
    }
    setState("sending");
    try {
      const res = await fetch(
        `/api/users/${address}/tokens/sponsor-mint?chain=${chainKey}&runId=${proof.runId}`,
        {
          method: "POST",
          headers: {
            [RUN_TOKEN_HEADER]: proof.token,
            ...nativeOnlyHeaders(!walletPaysGasInToken()),
          },
        },
      );
      if (res.status === 402) {
        setState("idle");
        await mint();
        return;
      }
      if (!res.ok) {
        track("nft_mint_failed", { reason: `sponsor_${res.status}` });
        setState(res.status === 429 ? "no_fee" : "error");
        setRefresh((n) => n + 1);
        return;
      }
      const body = (await res.json()) as { minted?: number; txHash?: string };
      setLastMinted(body.minted ?? 0);
      track("nft_mint_sponsored", { count: body.minted ?? 0, tx_hash: body.txHash ?? "" });
      setState("done");
      setRefresh((n) => n + 1);
    } catch (e) {
      log.warn("sponsored mint failed", {
        message: e instanceof Error ? e.message : String(e),
      });
      track("nft_mint_failed", { reason: "sponsor_network" });
      setState("error");
    }
  }, [address, chainKey, mint]);

  // A wallet with CELO pays the fee in CELO: the stablecoin figures below
  // say nothing about whether it can pay (QA on #699, 23 Dec 2026: a
  // CELO-only wallet was offered free and the server answered 402; one with
  // CELO and $0.05 in USDT had its Mint button disabled).
  const holdsCelo = balances.celo !== null && balances.celo > BigInt(0);

  // The most the player holds in any one fee currency, in dollars: a fee
  // is paid in one currency, so balances do not add up. Null until read,
  // and null for a CELO holder, so no batch is capped by stablecoins.
  const held = [balances.USDm, balances.USDC, balances.USDT];
  const feeFunds =
    balances.isLoading || balances.isError || holdsCelo
      ? null
      : held.reduce<number | null>((best, b) => {
          const n = b ? Number(b.formatted) : 0;
          return Number.isFinite(n) && n > (best ?? -1) ? n : best;
        }, null);

  // Offer the free mint when the server has some left today and the player
  // cannot pay the fee: no CELO and either no fee currency or a balance
  // under every quoted batch, or the wallet just said so. The server checks
  // again and answers 402 to a player who can pay, which falls back to the
  // paid mint.
  const chainForFee = getChain(chainKey);
  const cannotPay =
    state === "no_fee" ||
    (!holdsCelo &&
      (cannotPayAnyBatch(status?.quotes ?? [], feeFunds) ||
        playerHasNoFeeBalance(
          chainForFee.feeCurrencies.length,
          heldFeeAdaptersForWallet(chainForFee.feeCurrencies, balances).length,
          balances,
        )));
  const freeToday =
    status?.sponsor?.available && cannotPay ? Math.min(status.sponsor.freeToday, status.nextBatch) : 0;

  /**
   * Re-read the pending count. The run summary needs this: it mounts before
   * the claim finishes, so the first read predates the blocks the player has
   * just captured.
   */
  const reload = useCallback(() => setRefresh((n) => n + 1), []);

  return {
    feeFunds,
    status,
    state,
    mint,
    mintFree,
    freeToday,
    lastMinted,
    affordable,
    reload,
  };
}
