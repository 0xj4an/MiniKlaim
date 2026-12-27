"use client";

import { HexCheck } from "@/app/Hex";
import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { CloseButton } from "@/app/CloseButton";
import { fixedNumber } from "@/lib/formatNumber";
import { useLocale } from "@/lib/i18n";
import { MoveModeIcon } from "@/app/MoveModeIcon";
import { runMoveMode } from "@/lib/runs/moveMode";
import { createLogger } from "@/lib/logger";
import { track } from "@/lib/analytics";
import { type ClaimCap, capWhen } from "@/lib/runs/claimCap";
import { isRunClaiming } from "@/lib/wallet/claimInFlight";
import { useClaimRun } from "@/lib/wallet/useClaimRun";
import { usePendingClaim } from "@/lib/wallet/usePendingClaim";

const log = createLogger("ui:pendingClaim");

/**
 * Recovery surface for runs that finished server-side but never got minted
 * on-chain, typically because signal died between Finish and the mint tx.
 * The server is the source of truth via `hexes.mint_tx_hash`, and the
 * voucher endpoint is idempotent per run, so retries here are safe.
 */
const DEFERRED_UNTIL_KEY = "claim_deferred_until";

// The cap note is shown and tracked once per app open, not per mount: Home
// remounts on in-app navigation (Help, then Play), which brought it back
// and sent run_claim_capped twice in one session (QA on #828). Module
// state lasts until the page reloads, like the rest of a "visit".
const capVisit = { closed: false, tracked: false };

/** The next 00:00 UTC after `now`, in ms. */
function nextUtcMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export function PendingClaimPrompt({
  address,
  enabled,
}: {
  address: Address | null;
  enabled: boolean;
}) {
  const { t, locale } = useLocale();
  const { pending, freeLeft, freesAt, refresh } = usePendingClaim(address, enabled);
  const { claim, capInfo, playerPays } = useClaimRun(address, enabled);
  // A claim came back 429 daily_cap this visit (B030): the server's times.
  const [hitCap, setHitCap] = useState<ClaimCap | null>(null);
  const [state, setState] = useState<"idle" | "pending" | "error">("idle");
  // Closed for this visit. It comes back next time the app opens, which is
  // what counts the offers toward a sponsored mint.
  const [closed, setClosed] = useState(false);
  // "Minting tomorrow" after a deferred claim, until the player closes it.
  const [deferredNote, setDeferredNote] = useState(false);
  // The relayer's tx is out but not mined within the wait (B084).
  const [confirmingNote, setConfirmingNote] = useState(false);
  // After a deferred claim today's sponsor ceiling is spent, so any other
  // pending run would be deferred too: stop offering until the next UTC day
  // (the ceiling's day) instead of asking once per run.
  const [deferredToday, setDeferredToday] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return Date.now() < Number(localStorage.getItem(DEFERRED_UNTIL_KEY) ?? 0);
    } catch {
      return false;
    }
  });
  const [dismissed, setDismissed] = useState<Set<string>>(() => {
    // Load dismissed runs from localStorage
    if (typeof window === "undefined") return new Set();
    try {
      const stored = localStorage.getItem("dismissed_pending_claims");
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  });

  // Checked at render time, not when the list is fetched: a run whose claim
  // is already in flight must not be offered again, and the run page
  // re-renders the moment that claim settles (so a failed claim comes back).
  const next = pending.find((r) => {
    if (dismissed.has(r.id)) return false;
    if (isRunClaiming(r.id)) return false;
    return true;
  });
  // Count one offer per run per visit. The server ignores repeats within a
  // few hours, so focus events and reloads do not inflate it. After enough
  // offers a player who cannot pay gets the run minted by the relayer.
  const offeredRef = useRef<Set<string>>(new Set());
  const nextId = next?.id ?? null;
  useEffect(() => {
    if (!nextId || !enabled || !address) return;
    if (offeredRef.current.has(nextId)) return;
    offeredRef.current.add(nextId);
    void fetch(`/api/runs/${nextId}/offered`, { method: "POST" }).catch(() => {
      // Best effort; the next visit counts it.
    });
  }, [nextId, enabled, address]);

  // Today's free claims are used up: a tap would only get 429 again, so the
  // card says when they come back and that the blocks save by themselves,
  // with no claim button (B030; one player got 31 x 429 in a row).
  const cap: ClaimCap | null =
    hitCap ??
    (freeLeft === 0 && next ? { freesAt, autoMintAt: next.autoMintAt ?? null } : null);
  const [capClosed, setCapClosedState] = useState(() => capVisit.closed);
  const closeCap = () => {
    capVisit.closed = true;
    setCapClosedState(true);
  };
  const capShown =
    cap !== null && !!next && enabled && !!address && !closed && !capClosed && !deferredToday;
  const capFreesAt = cap?.freesAt ?? null;
  const capSource = hitCap ? "claim_429" : "pending";
  useEffect(() => {
    if (!capShown || capVisit.tracked) return;
    capVisit.tracked = true;
    track("run_claim_capped", {
      freeLeft: freeLeft ?? 0,
      freesAt: capFreesAt,
      source: capSource,
    });
  }, [capShown, capFreesAt, freeLeft, capSource]);

  if (confirmingNote && !closed && enabled && address) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        onClick={() => setConfirmingNote(false)}
      >
        <div
          role="status"
          className="relative w-full max-w-sm rounded-2xl bg-mk-surface p-6 text-center shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-base font-bold text-mk-text">{t("claim.confirming")}</p>
          <button
            type="button"
            onClick={() => setConfirmingNote(false)}
            className="mk-btn mt-5 w-full px-4"
          >
            {t("claim.deferred.ok")}
          </button>
        </div>
      </div>
    );
  }

  if (deferredNote && !closed && enabled && address) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        onClick={() => setDeferredNote(false)}
      >
        <div
          role="status"
          className="relative w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <HexCheck className="mx-auto h-8 w-8 text-emerald-600" />
          <p className="mt-3 text-base font-bold text-zinc-900">
            {t("claim.deferred")}
          </p>
          <p className="mt-1 text-sm text-zinc-500">{t("claim.deferred.body")}</p>
          <button
            type="button"
            onClick={() => setDeferredNote(false)}
            className="mk-btn mt-5 w-full px-4"
          >
            {t("claim.deferred.ok")}
          </button>
        </div>
      </div>
    );
  }

  if (!next || !enabled || !address || closed || deferredToday) return null;

  const close = () => {
    if (state !== "pending") setClosed(true);
  };

  const totalBlocks = pending.reduce((sum, r) => sum + (r.pendingHexes ?? 0), 0);

  const distLabel =
    next.distanceMeters >= 1000
      ? `${fixedNumber(next.distanceMeters / 1000, locale, 2)} km`
      : `${next.distanceMeters} m`;

  const runClaim = async (stopOnCap = true) => {
    setState("pending");
    try {
      const outcome = await claim(next.id, { stopOnCap });
      log.info("pending claim outcome", { id: next.id, outcome });
      if (outcome === "capped") {
        // No retry: the card turns into the cap note (B030).
        setHitCap(capInfo() ?? { freesAt, autoMintAt: next.autoMintAt ?? null });
        setState("idle");
        return;
      }
      if (outcome === "failed") {
        setState("error");
        return;
      }
      if (outcome === "deferred") {
        // Kept by the server and minted later: not this prompt's job any
        // more, and offering it again would only ask for it again.
        setDeferredNote(true);
        setDeferredToday(true);
        try {
          localStorage.setItem(DEFERRED_UNTIL_KEY, String(nextUtcMidnight(Date.now())));
        } catch {
          // Private mode: this visit still stops asking.
        }
        setDismissed((s) => {
          const updated = new Set(s).add(next.id);
          localStorage.setItem("dismissed_pending_claims", JSON.stringify([...updated]));
          return updated;
        });
        setState("idle");
        return;
      }
      if (outcome === "confirming") {
        // Not offered again this visit: the server records the tx when it
        // lands, and asking again would only wait on the same tx.
        setConfirmingNote(true);
        setDismissed((s) => new Set(s).add(next.id));
        setState("idle");
        return;
      }
      if (outcome === "no-hexes") {
        setDismissed((s) => {
          const updated = new Set(s).add(next.id);
          localStorage.setItem("dismissed_pending_claims", JSON.stringify([...updated]));
          return updated;
        });
      }
      refresh();
      setState("idle");
    } catch (e) {
      log.error("pending claim threw", {
        message: e instanceof Error ? e.message : String(e),
      });
      setState("error");
    }
  };

  if (cap) {
    if (capClosed) return null;
    const words = {
      today: t("claim.capped.today"),
      tomorrow: t("claim.capped.tomorrow"),
      soon: t("claim.capped.soon"),
    };
    const lang = locale === "es" ? "es" : "en";
    const now = new Date();
    // Sooner first, so the player sees which one to wait for (Design).
    const rows = (
      [
        { key: "claim.capped.freeAt", iso: cap.freesAt },
        { key: "claim.capped.autoAt", iso: cap.autoMintAt },
      ] as const
    )
      .map((r) => ({ ...r, when: capWhen(r.iso, lang, now, words), at: Date.parse(r.iso ?? "") }))
      .filter((r) => r.when !== null)
      .sort((a, b) => a.at - b.at)
      // "Or ..." only reads right as the second row (QA on #828).
      .map((r, i) =>
        i === 0 && r.key === "claim.capped.autoAt"
          ? { ...r, key: "claim.capped.autoAtFirst" as const }
          : r,
      );
    // No free claim coming back to wait for: the body only says they save.
    const autoOnly = rows.length === 1 && rows[0].key === "claim.capped.autoAtFirst";
    return (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        onClick={closeCap}
      >
        <div
          role="status"
          className="relative w-full max-w-sm rounded-2xl bg-mk-surface p-6 text-center shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <CloseButton
            onClick={closeCap}
            label={t("claim.capped.ok")}
            className="absolute top-3 right-3"
          />
          <HexCheck className="mx-auto h-8 w-8 text-mk-guard-chip" />
          <p className="mt-3 px-6 text-base font-bold text-balance text-mk-text">
            {t("claim.capped.title")}
          </p>
          <p className="mt-2 text-sm text-pretty text-mk-sub">
            {t(autoOnly ? "claim.capped.bodyAutoOnly" : "claim.capped.body")}
          </p>
          {rows.length > 0 && (
            <dl className="mt-4 space-y-1 rounded-xl bg-mk-well px-4 py-3 text-left text-[13px]">
              {rows.map((r) => (
                <div key={r.key} className="flex justify-between gap-3">
                  <dt className="leading-snug text-mk-sub">{t(r.key)}</dt>
                  <dd className="shrink-0 font-semibold whitespace-nowrap text-mk-text">{r.when}</dd>
                </div>
              ))}
            </dl>
          )}
          <button
            type="button"
            onClick={closeCap}
            className="mk-btn mt-5 w-full px-4"
          >
            {t("claim.capped.ok")}
          </button>
          {playerPays && (
            // Paying the fee is still the player's choice, as before B030:
            // claim() without stopOnCap hands the claim to their wallet.
            <button
              type="button"
              // The note stays up while the wallet asks, so a rejected or
              // failed payment shows its error here instead of falling back
              // to the claim card, whose tap would only get 429 again.
              onClick={() => void runClaim(false)}
              disabled={state === "pending"}
              className="mt-2 w-full py-2 text-sm font-medium text-balance text-mk-sub underline underline-offset-2 disabled:opacity-60"
            >
              {state === "pending" ? t("pendingClaim.pending") : t("claim.capped.payNow")}
            </button>
          )}
          {state === "error" && (
            <p className="mt-2 text-center text-xs text-mk-danger">{t("pendingClaim.error")}</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onClick={close}
    >
      <div
        className="relative w-full max-w-sm rounded-2xl bg-mk-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <CloseButton
          onClick={close}
          label={t("pendingClaim.later")}
          className="absolute top-3 right-3"
        />
        <p className="px-8 text-center text-base font-bold text-mk-text">
          {t("pendingClaim.title")}
        </p>
        <p className="mt-2 text-center text-sm text-mk-sub">
          {t("pendingClaim.body")}
        </p>
        {pending.length > 1 && (
          <p className="mt-1 text-center text-xs font-medium text-mk-orange-text">
            {[
              t("pendingClaim.runs").replace("{n}", String(pending.length)),
              t(
                totalBlocks === 1
                  ? "pendingClaim.waiting.one"
                  : "pendingClaim.waiting",
              ).replace("{n}", String(totalBlocks)),
            ].join(locale === "es" ? ", " : " · ")}
          </p>
        )}
        <div className="mt-4 flex justify-center gap-8 text-center">
          <div>
            <div className="mk-num text-2xl text-mk-text">
              {next.pendingHexes ?? next.hexesClaimed}
            </div>
            <div className="text-[12px] text-mk-sub">
              {t("pendingClaim.blocks")}
            </div>
          </div>
          <div>
            <div className="mk-num flex items-center justify-center gap-1 text-2xl text-mk-text">
              <MoveModeIcon mode={runMoveMode(next)} />
              {distLabel}
            </div>
            <div className="text-[12px] text-mk-sub">
              {t("pendingClaim.distance")}
            </div>
          </div>
        </div>
        {state === "error" && (
          <p className="mt-3 text-center text-xs text-mk-danger">
            {t("pendingClaim.error")}
          </p>
        )}
        <button
            onClick={() => void runClaim()}
            disabled={state === "pending"}
            className="mk-btn mt-5 w-full px-4 disabled:opacity-60"
          >
            {state === "pending"
              ? t("pendingClaim.pending")
              : t("pendingClaim.cta")}
        </button>
        <button
          type="button"
          onClick={close}
          disabled={state === "pending"}
          className="mt-2 w-full py-2 text-sm font-medium text-mk-sub hover:text-mk-sub disabled:opacity-60"
        >
          {t("pendingClaim.later")}
        </button>
      </div>
    </div>
  );
}
