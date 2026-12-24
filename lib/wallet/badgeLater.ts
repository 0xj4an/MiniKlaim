import type { BadgeClaimFailure } from "@/lib/wallet/useClaimBadges";

/**
 * The badge prompt's "later" mark, kept in sessionStorage per wallet and per
 * set of badges (the same key as before, so Privacy needs no change).
 *
 * "1" is the player's own "Later" on the home card: only that card honours it.
 * "cap" is set when a claim came back 429 daily_cap (B107): no claim can go
 * through again until tomorrow, so neither the card nor the pop-up offers it
 * again this session. One player tapped Claim 59 times against that limit.
 */
export type LaterMark = "later" | "cap";

type SessionStore = Pick<Storage, "getItem" | "setItem">;

function store(): SessionStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function laterStorageKey(address: string, ids: number[]): string {
  return `mk:badgeLater:${address.toLowerCase()}:${[...ids].sort((a, b) => a - b).join(",")}`;
}

/** Whether a prompt of this kind should stay hidden for these badges. */
export function isLater(
  key: string,
  variant: "modal" | "card",
  s: SessionStore | null = store(),
): boolean {
  let v: string | null = null;
  try {
    v = s?.getItem(key) ?? null;
  } catch {
    return false;
  }
  if (v === "cap") return true;
  return variant === "card" && v === "1";
}

export function markLater(
  key: string,
  mark: LaterMark,
  s: SessionStore | null = store(),
): void {
  try {
    // A daily cap outranks the player's own Later: tapping Later on the cap
    // error must not bring the pop-up back for a claim that cannot succeed.
    if (mark === "later" && s?.getItem(key) === "cap") return;
    s?.setItem(key, mark === "cap" ? "cap" : "1");
  } catch {
    // Private mode or storage blocked: the prompt just comes back on reload.
  }
}

/** A failed claim that no retry can fix today. */
export function failureHidesClaim(why: BadgeClaimFailure): boolean {
  return why === "daily_cap";
}
