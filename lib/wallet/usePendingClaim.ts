"use client";

import { LATER_RANK, queuedFetch } from "@/lib/client/apiQueue";
import { useCallback, useEffect, useState } from "react";
import { createLogger } from "@/lib/logger";

const log = createLogger("wallet:pendingClaim");

export type PendingClaimRun = {
  id: string;
  startedAt: string;
  endedAt: string;
  hexesClaimed: number;
  distanceMeters: number;
  /** Hexes of this run not yet on-chain. */
  pendingHexes: number;
  moveMode?: string | null;
  /** Visits that have shown this run so far. */
  offers: number;
  /** When the backlog pass mints this run by itself (B030). */
  autoMintAt?: string | null;
};

export type UsePendingClaim = {
  pending: PendingClaimRun[];
  /**
   * Blocks the relayer still mints free for this player today; null until
   * known (or from an older server). At 0 a claim tap only gets 429.
   */
  freeLeft: number | null;
  /** When today's free claims start coming back. */
  freesAt: string | null;
  refresh: () => void;
};

/**
 * Detects finished runs whose hexes were never minted on-chain. Refetches on
 * mount, on window focus (user returned to the app), and on the `online`
 * event (device regained connectivity). The voucher endpoint is idempotent
 * per run, so a stale refresh cannot cause a double-mint.
 */
export function usePendingClaim(
  address: string | null,
  enabled: boolean,
): UsePendingClaim {
  const [pending, setPending] = useState<PendingClaimRun[]>([]);
  const [freeLeft, setFreeLeft] = useState<number | null>(null);
  const [freesAt, setFreesAt] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const refresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !address) {
      setPending([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        // After the first paint, but first in that line (B108).
        const res = await queuedFetch(
          `/api/users/${address.toLowerCase()}/runs/pending-claim`,
          undefined,
          { priority: "later", rank: LATER_RANK.pendingClaim },
        );
        if (!res.ok) {
          log.warn("pending claim fetch bad status", { status: res.status });
          return;
        }
        const data = (await res.json()) as {
          runs: PendingClaimRun[];
          freeLeft?: unknown;
          freesAt?: unknown;
        };
        if (!cancelled) {
          setPending(data.runs);
          setFreeLeft(typeof data.freeLeft === "number" ? data.freeLeft : null);
          setFreesAt(typeof data.freesAt === "string" ? data.freesAt : null);
          log.debug("pending claim runs", { count: data.runs.length });
        }
      } catch (e) {
        log.warn("pending claim fetch failed", {
          message: e instanceof Error ? e.message : String(e),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, enabled, refreshKey]);

  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => refresh();
    const onOnline = () => refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, [enabled, refresh]);

  return { pending, freeLeft, freesAt, refresh };
}
