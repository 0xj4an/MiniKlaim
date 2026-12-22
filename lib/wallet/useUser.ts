"use client";

import { useCallback, useEffect, useState } from "react";
import { setPersonUsername } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import { ensureOwnerKey, forgetOwnerKey, ownerKeyHeaders } from "@/lib/wallet/ownerKey";
import { shouldAskOwnerKeyOnLoad } from "@/lib/wallet/ownerKeyRefusal";

const log = createLogger("wallet:user");

export type User = {
  address: string;
  username: string | null;
  createdAt: string;
  lastRunAt: string | null;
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
  setUsername: (username: string) => Promise<SetUsernameResult>;
};

export function useUser(address: string | null): UseUser {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const chainKey = useActiveChainKey();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!address) {
        if (!cancelled) setUser(null);
        return;
      }
      setIsLoading(true);
      try {
        // A 503 means the server ran out of time, not that there is no
        // player: ask again a couple of times, and never read it as
        // { user: null } (that would offer a first name to a named player).
        let res = await fetch(`/api/users/${address.toLowerCase()}?chain=${chainKey}`);
        for (let i = 0; res.status === 503 && i < 2 && !cancelled; i++) {
          await new Promise((r) => setTimeout(r, 3_000));
          res = await fetch(`/api/users/${address.toLowerCase()}?chain=${chainKey}`);
        }
        if (!res.ok) throw new Error(`status ${res.status}`);
        const data = (await res.json()) as { user: User | null };
        if (!cancelled) setUser(data.user);
        setPersonUsername(data.user?.username);
        // Get the owner key while the wallet is new: a wallet with nothing
        // yet gets one for free, and naming it later needs it. Any other
        // wallet is asked only when it renames or links, since the answer
        // on load was a refusal nobody acted on (B063).
        if (shouldAskOwnerKeyOnLoad(data.user)) void ensureOwnerKey(address, "load");
      } catch (e) {
        log.error("fetch user failed", {
          message: e instanceof Error ? e.message : String(e),
        });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, chainKey]);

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
        setUser(data.user);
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

  return { user, isLoading, setUsername };
}
