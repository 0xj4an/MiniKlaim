import { formatUnits } from "viem";
import { DROP_TOKENS, dropTokenByAddress } from "@/lib/drops/config";

/** "1 USDT", "5,000 COPm". Client-safe. */
export function formatPrize(token: string, amount: string, locale: string = "en"): string {
  const sym = dropTokenByAddress(token);
  if (!sym) return amount;
  const value = Number(formatUnits(BigInt(amount), DROP_TOKENS[sym].decimals));
  return `${value.toLocaleString(locale === "es" ? "es-CO" : "en-US", { maximumFractionDigits: 2 })} ${sym}`;
}

/**
 * `amount` rounded to the 2 decimals formatPrize shows: "down" for what a
 * player has, "up" for what they are missing, so a short balance never
 * reads as enough (0.996 USDT shows 0.99, missing 0.01, not 1 and 0).
 * Unknown token: the amount as is.
 */
export function roundTokenAmount(token: string, amount: bigint, mode: "down" | "up"): bigint {
  const sym = dropTokenByAddress(token);
  if (!sym) return amount;
  const decimals = DROP_TOKENS[sym].decimals;
  if (decimals <= 2) return amount;
  const step = BigInt(10) ** BigInt(decimals - 2);
  const rest = amount % step;
  if (rest === BigInt(0)) return amount;
  return mode === "down" ? amount - rest : amount - rest + step;
}
