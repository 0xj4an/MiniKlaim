import type { Address } from "viem";
import type { FeeCurrency } from "@/lib/onchain/chains";
import { TOKENS, type TokenSymbol } from "@/lib/tokens";

/**
 * Blocks one player claim tx is meant to carry (PLAYER_TX_MAX_HEXES_RECORDED
 * in sponsorRules, which the client cannot import). A bigger run gets the
 * card without a pay button: the backlog records it.
 */
export const CAP_PAY_MAX_HEXES = 8_000;

/**
 * What the player pays to record the rest of a run themselves once the daily
 * free limit is spent (owner, 2026-12-27), and in which money: the token the
 * wallet would really be charged in. Pure, so the card and the send agree.
 *
 * Stablecoins come first in the chain's own order (as the claim send tries
 * them), but only one whose balance covers the fee: a dust balance would
 * fail and leave the price on the card wrong. Then CELO, if it covers it.
 * Null when nothing covers it: the card then shows no pay button.
 */
export type CapPay = {
  symbol: TokenSymbol | "CELO";
  /** Smallest unit of that token. */
  amount: bigint;
  decimals: number;
  /** Set for a stablecoin: the feeCurrency the send must use. */
  adapter: Address | null;
};

export function pickCapPay(args: {
  feeWei: bigint;
  rate: { numerator: bigint; denominator: bigint } | null;
  /** Stablecoins this wallet can pay gas in and holds (heldFeeAdaptersForWallet). */
  held: FeeCurrency[];
  balances: Partial<Record<TokenSymbol, { value: bigint } | null>>;
  celo: bigint | null;
}): CapPay | null {
  const { feeWei, rate, held, balances, celo } = args;
  if (feeWei <= 0n) return null;
  if (rate && rate.denominator > 0n) {
    for (const fc of held) {
      const decimals = TOKENS[fc.symbol].decimals;
      const amount = tokenUnits(feeWei, rate, decimals);
      const bal = balances[fc.symbol]?.value ?? 0n;
      if (amount > 0n && bal >= amount) {
        return { symbol: fc.symbol, amount, decimals, adapter: fc.adapter };
      }
    }
  }
  if (celo !== null && celo >= feeWei) {
    return { symbol: "CELO", amount: feeWei, decimals: 18, adapter: null };
  }
  return null;
}

/** CELO wei to token units, rounded up so the card never under-promises. */
function tokenUnits(
  feeWei: bigint,
  rate: { numerator: bigint; denominator: bigint },
  decimals: number,
): bigint {
  const num = feeWei * rate.numerator * 10n ** BigInt(decimals);
  const den = rate.denominator * 10n ** 18n;
  return (num + den - 1n) / den;
}

/** "0.06 USDT" / "0,06 USDT": up to two decimals, rounded up, never "0". */
export function formatCapPay(pay: CapPay, locale: "es" | "en"): string {
  const scale = 10n ** BigInt(pay.decimals);
  let cents = (pay.amount * 100n + scale - 1n) / scale;
  if (cents < 1n) cents = 1n;
  const value = Number(cents) / 100;
  const text = new Intl.NumberFormat(locale === "es" ? "es-CO" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
  return `${text} ${pay.symbol}`;
}
