"use client";

import { useCallback, useEffect, useState } from "react";
import { setPersonUsername } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import { afterNameSave, fetchUser, type UserStatus } from "@/lib/wallet/fetchUser";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import { ensureOwnerKey, forgetOwnerKey, ownerKeyHeaders } from "@/lib/wallet/ownerKey";
import { shouldAskOwnerKeyOnLoad } from "@/lib/wallet/ownerKeyRefusal";

const log = createLogger("wallet:user");

export type User = {
  address: string;
  username: string | null;
  createdAt: string;
  lastRunAt: string | null;
  /** "Who invited you?" can still be answered (Backend: 2nd run day, once, no crew). */
  inviteCodeOpen?: boolean;
};

export type SetUsernameResult = {
  ok: boolean;
  error?: string;
  /** Set when the name belongs to another wallet: that wallet, shortened. */
  takenBy?: string;
  /** This phone cannot prove it owns the wallet, so the name cannot change. */
  proofNeeded?: boolean;
  /** The phone's key was replaced on another phone (first answer only). */
  replaced?: boolean;
  /** HTTP status of a refused save; missing when the request never got an answer. */
  status?: number;
};

export type UseUser = {
  user: User | null;
  isLoading: boolean;
  /**
   * "unknown" when the server never answered: the player may have a name,
   * so do not offer a first one (see needsFirstName). retry asks again.
   */
  status: UserStatus;
  retry: () => void;
  setUsername: (username: string) => Promise<SetUsernameResult>;
};

export function useUser(address: string | null): UseUser {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState<UserStatus>("idle");
  const [attempt, setAttempt] = useState(0);
  const chainKey = useActiveChainKey();
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!address) {
        if (!cancelled) {
          setUser(null);
          setStatus("idle");
        }
        return;
      }
      setIsLoading(true);
      setStatus("loading");
      try {
        const result = await fetchUser(address, chainKey, { cancelled: () => cancelled });
        if (cancelled) return;
        if (result.status === "unknown") {
          // No player shown (an earlier one may be another wallet's), and
          // the screens show "try again" instead of a first-name form.
          log.error("fetch user failed", { message: result.error });
          setUser(null);
          setStatus("unknown");
          return;
        }
        setUser(result.user);
        setStatus("known");
        setPersonUsername(result.user?.username);
        // Get the owner key while the wallet is new: a wallet with nothing
        // yet gets one for free, and naming it later needs it. Any other
        // wallet is asked only when it renames or links, since the answer
        // on load was a refusal nobody acted on (B063).
        if (shouldAskOwnerKeyOnLoad(result.user)) void ensureOwnerKey(address, "load");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, chainKey, attempt]);

  const setUsername = useCallback<UseUser["setUsername"]>(
    async (username) => {
      if (!address) return { ok: false, error: "not connected" };
      try {
        let sentKey = false;
        const send = async () => {
          const keyHeaders = await ownerKeyHeaders(address);
          sentKey = Object.keys(keyHeaders).length > 0;
          return fetch(`/api/users/${address.toLowerCase()}/username?chain=${chainKey}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...keyHeaders },
            body: JSON.stringify({ username }),
          });
        };
        let res = await send();
        // The key on this phone may have been replaced from another one, so
        // drop it and try once more. Only when a key was sent: with none to
        // drop the second try is the same request, and it doubled every
        // refused rename (16 per wallet on 15 Nov 2026).
        let replaced = false;
        if (res.status === 403 && sentKey) {
          const first = (await res
            .clone()
            .json()
            .catch(() => null)) as { replaced?: boolean } | null;
          replaced = first?.replaced === true;
          forgetOwnerKey(address);
          res = await send();
        }
        const data = (await res.json()) as
          | { user: User }
          | { error: string; code?: string; owner?: string };
        if (!res.ok || "error" in data) {
          const error = "error" in data ? data.error : `status ${res.status}`;
          log.warn("set username failed", { error });
          return {
            ok: false,
            error,
            status: res.status,
            ...("error" in data && data.code === "taken"
              ? { takenBy: data.owner ?? "" }
              : {}),
            ...("error" in data && data.code === "proof-needed"
              ? { proofNeeded: true, replaced }
              : {}),
          };
        }
        // The name route answers without lastRunAt or inviteCodeOpen: keep
        // the loaded ones, or Home would treat a player who has run as new
        // and /me would hide the invite link from a brand-new wallet.
        setUser((prev) => afterNameSave(prev, data.user));
        setStatus("known");
        setPersonUsername(data.user.username);
        log.info("username updated", { username: data.user.username });
        return { ok: true };
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        log.error("set username error", { error });
        return { ok: false, error };
      }
    },
    [address, chainKey],
  );

  return { user, isLoading, status, retry, setUsername };
}
