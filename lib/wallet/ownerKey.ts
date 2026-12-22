"use client";

import { createLogger } from "@/lib/logger";
import { track } from "@/lib/analytics";
import { runTokensFor } from "@/lib/wallet/runTokens";
import {
  REFUSED_FOR_MS,
  forgetRefusal,
  refusedRecently,
  rememberRefusal,
} from "@/lib/wallet/ownerKeyRefusal";

/** Why the key was asked for: the wallet just loaded, or the player acted. */
export type OwnerKeyTrigger = "load" | "action";

const log = createLogger("wallet:ownerKey");

/**
 * This phone's owner key per wallet. Name changes and link codes must send
 * it, because MiniPay cannot sign and the address alone proves nothing. Kept
 * in localStorage: clearing the app's data loses it, and it comes back only
 * while this phone still holds a run token from before owner keys existed.
 * See lib/ownerKeyRules.ts.
 */

const KEY = "miniklaim_owner_keys";
export const OWNER_KEY_HEADER = "x-owner-key";

const memory: Record<string, string> = {};
const inflight = new Map<string, Promise<string | null>>();
// A refusal does not change by asking again, and the app asked on every
// load. Remembered in the phone's storage (lib/wallet/ownerKeyRefusal.ts),
// with this copy for a phone whose storage cannot be written.
const refusedAt = new Map<string, number>();

function phoneStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function load(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? { ...(JSON.parse(raw) as Record<string, string>), ...memory } : { ...memory };
  } catch {
    return { ...memory };
  }
}

function save(address: string, key: string) {
  memory[address] = key;
  try {
    const store = load();
    store[address] = key;
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // Private mode or storage full: the in-memory copy covers this session.
  }
}

/**
 * The key for this wallet, asking the server for one when the phone has
 * none yet. Null when the server will not hand it to this phone.
 */
export function ensureOwnerKey(
  address: string,
  trigger: OwnerKeyTrigger = "action",
): Promise<string | null> {
  const lower = address.toLowerCase();
  const held = load()[lower];
  if (held) return Promise.resolve(held);
  const pending = inflight.get(lower);
  if (pending) return pending;
  const refused = refusedAt.get(lower);
  if (
    (refused !== undefined && Date.now() - refused < REFUSED_FOR_MS) ||
    refusedRecently(phoneStorage(), lower, Date.now())
  ) {
    return Promise.resolve(null);
  }
  const request = (async () => {
    try {
      const res = await fetch(`/api/users/${lower}/owner-key`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runs: runTokensFor(lower).slice(0, 50) }),
      });
      if (!res.ok) {
        log.info("owner key not issued", { status: res.status });
        if (res.status === 403) {
          refusedAt.set(lower, Date.now());
          rememberRefusal(phoneStorage(), lower, Date.now());
          track("owner_key_refused", {
            run_tokens: runTokensFor(lower).length,
            trigger,
          });
        }
        return null;
      }
      const data = (await res.json()) as { key?: string };
      if (!data.key) return null;
      save(lower, data.key);
      return data.key;
    } catch (e) {
      log.warn("owner key request failed", {
        message: e instanceof Error ? e.message : String(e),
      });
      return null;
    } finally {
      inflight.delete(lower);
    }
  })();
  inflight.set(lower, request);
  return request;
}

/**
 * Keep a key the server just handed out after the phone proved the wallet
 * (B063c), and forget that it was ever refused here.
 */
export function saveOwnerKey(address: string, key: string) {
  const lower = address.toLowerCase();
  save(lower, key);
  refusedAt.delete(lower);
  forgetRefusal(phoneStorage(), lower);
}

/** Drop a key the server no longer accepts (another phone replaced it). */
export function forgetOwnerKey(address: string) {
  const lower = address.toLowerCase();
  delete memory[lower];
  try {
    const store = load();
    delete store[lower];
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // Nothing stored to drop.
  }
}

/** Headers carrying this wallet's key, after fetching it if needed. */
export async function ownerKeyHeaders(
  address: string,
): Promise<Record<string, string>> {
  const key = await ensureOwnerKey(address, "action");
  return key ? { [OWNER_KEY_HEADER]: key } : {};
}

/**
 * Headers carrying the key this phone already holds, without asking the
 * server for one. For reads that are only worth showing to a proven phone
 * (the crew card): a wallet without a key is not sent through the owner-key
 * request on every page load (B063 asks only on rename or link).
 */
export function heldOwnerKeyHeaders(address: string): Record<string, string> {
  const key = load()[address.toLowerCase()];
  return key ? { [OWNER_KEY_HEADER]: key } : {};
}
