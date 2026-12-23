import { formatUnits } from "viem";
import { DROP_TOKENS, dropTokenByAddress } from "@/lib/drops/config";

/**
 * B095: a player whose wallet holds less than the entry fee. Instead of an
 * Enter button that fails with a red error, the card says how much they have
 * and how much is missing, and offers MiniPay's add-cash screen.
 */

/** MiniPay's add-cash deeplink, scoped to the token the entry is paid in. */
export const ADD_CASH_URL = "https://link.minipay.xyz/add_cash?tokens=USDT";

export type Shortfall = { balance: bigint; gap: bigint };

/**
 * The gap between what the wallet holds and the entry fee, from the balance
 * the API read. Null when the balance is unknown or already enough.
 */
export function entryShortfall(
  balance: string | null | undefined,
  fee: string,
): Shortfall | null {
  if (balance === null || balance === undefined) return null;
  let have: bigint;
  try {
    have = BigInt(balance);
  } catch {
    return null;
  }
  const need = BigInt(fee);
  return have < need ? { balance: have, gap: need - have } : null;
}

/** "0.40" (EN) or "0,40" (ES): always two decimals, no symbol. */
export function formatTokenAmount(
  token: string,
  amount: bigint,
  locale: string,
): string {
  const sym = dropTokenByAddress(token);
  const decimals = sym ? DROP_TOKENS[sym].decimals : 6;
  const value = Number(formatUnits(amount, decimals));
  return value.toLocaleString(locale === "es" ? "es-CO" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * The add-cash tap, kept for this tab: MiniPay may reload the mini app on
 * the way back, and the card still has to know the player went to add cash.
 */
const KEY = "mk.addCash";
/** After this the tap is old news: a later top-up is not "after add cash". */
export const ADD_CASH_MEMORY_MS = 60 * 60_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): Store | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function rememberAddCash(challengeId: string, now = Date.now(), s = store()): void {
  try {
    s?.setItem(KEY, JSON.stringify({ challengeId, at: now }));
  } catch {
    // Private mode or full storage: the in-memory flag still covers this visit.
  }
}

export function wentToAddCash(challengeId: string, now = Date.now(), s = store()): boolean {
  try {
    const raw = s?.getItem(KEY);
    if (!raw) return false;
    const v = JSON.parse(raw) as { challengeId?: string; at?: number };
    if (v.challengeId !== challengeId || typeof v.at !== "number") return false;
    if (now - v.at > ADD_CASH_MEMORY_MS) {
      s?.removeItem(KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function forgetAddCash(s = store()): void {
  try {
    s?.removeItem(KEY);
  } catch {
    // Nothing to clean.
  }
}
