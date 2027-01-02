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
import { type ClaimCap } from "@/lib/runs/claimCap";
import { CAP_PAY_MAX_HEXES, type CapPay, formatCapPay } from "@/lib/runs/capPay";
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

// The limit card is shown and tracked once per run per app open, not per
// mount: Home remounts on in-app navigation (Help, then Play), which brought
// it back and sent run_claim_capped twice in one session (QA on #828). Per
// run, so a run finished over the limit still gets its card after an older
// one was closed. Module state lasts until the page reloads, like the rest
// of a "visit".
const capVisit = { closed: new Set<string>(), tracked: new Set<string>() };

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
  const { pending, freeLeft, freesAt, dailyCap, feeRate, pendingRuns, pendingBlocks, refresh } = usePendingClaim(
    address,
    enabled,
  );
  const { claim, capInfo, capPayFor } = useClaimRun(address, enabled);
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
  const [, setCapClosedTick] = useState(0);
  const capClosed = !!nextId && capVisit.closed.has(nextId);
  const closeCap = () => {
    if (nextId) capVisit.closed.add(nextId);
    setCapClosedTick((n) => n + 1);
  };
  const capShown =
    cap !== null && !!next && enabled && !!address && !closed && !capClosed && !deferredToday;
  const capFreesAt = cap?.freesAt ?? null;
  const capSource = hitCap ? "claim_429" : "pending";
  useEffect(() => {
    if (!capShown || !nextId || capVisit.tracked.has(nextId)) return;
    capVisit.tracked.add(nextId);
    track("run_claim_capped", {
      freeLeft: freeLeft ?? 0,
      freesAt: capFreesAt,
      source: capSource,
    });
  }, [capShown, capFreesAt, freeLeft, capSource, nextId]);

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
          <p className="mk-title text-mk-text">{t("claim.confirming")}</p>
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
          <p className="mt-3 mk-title text-zinc-900">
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

  // The server's counts leave out runs on a Trust and Safety hold (B073);
  // an older server sends none, so count the list as before.
  const runCount = pendingRuns ?? pending.length;
  const totalBlocks =
    pendingBlocks ?? pending.reduce((sum, r) => sum + (r.pendingHexes ?? 0), 0);

  const distLabel =
    next.distanceMeters >= 1000
      ? `${fixedNumber(next.distanceMeters / 1000, locale, 2)} km`
      : `${next.distanceMeters} m`;

  const runClaim = async (stopOnCap = true, pay: CapPay | null = null) => {
    setState("pending");
    try {
      const outcome = await claim(next.id, { stopOnCap, pay });
      log.info("pending claim outcome", { id: next.id, outcome });
      if (outcome === "capped") {
        // No retry: the card turns into the cap note (B030).
        setHitCap(capInfo() ?? { freesAt, autoMintAt: next.autoMintAt ?? null });
        // Read again so the card gets this run's price (only quoted past the limit).
        refresh();
        setState("idle");
        return;
      }
      if (outcome === "failed") {
        setState("error");
        return;
      }
      if (outcome === "held") {
        // On a Trust and Safety hold (B073): no note and no pause until
        // tomorrow, since the player's other runs are not held. Skipped for
        // this visit only, so the card moves on; it stays pending as usual.
        setDismissed((s) => new Set(s).add(next.id));
        setState("idle");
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
    let feeWei: bigint | null = null;
    try {
      feeWei = next.feeWei ? BigInt(next.feeWei) : null;
    } catch {
      feeWei = null;
    }
    // Only this run's blocks: the card records the newest pending run, and
    // comes back for the next one.
    const pay = (next.pendingHexes ?? 0) <= CAP_PAY_MAX_HEXES ? capPayFor(feeWei, feeRate) : null;
    const lang = locale === "es" ? "es" : "en";
    return (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        onClick={closeCap}
      >
        <div
          role="status"
          className="relative w-full max-w-sm rounded-2xl bg-mk-surface px-5 pt-5 pb-4 text-left shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <CloseButton
            onClick={closeCap}
            label={t("claim.capped.ok")}
            className="absolute top-2 right-2"
          />
          <p className="mk-title pr-10 text-[20px] leading-6 text-balance text-mk-text">{t("claim.capPay.title")}</p>
          <p className="mt-1 text-[15px] leading-[22px] text-pretty text-mk-sub">
            {dailyCap !== null
              ? t("claim.capPay.line").replace("{cap}", fixedNumber(dailyCap, locale, 0))
              : t("claim.capPay.lineNoCap")}
          </p>
          {pay ? (
            <>
              <button
                type="button"
                // The card stays up while the wallet asks, so a declined or
                // failed payment shows here instead of falling back to the
                // claim card, whose tap would only get 429 again.
                onClick={() => void runClaim(false, pay)}
                disabled={state === "pending"}
                className="mk-btn mt-4 w-full px-4 disabled:opacity-60"
              >
                {state === "pending"
                  ? t("pendingClaim.pending")
                  : t("claim.capPay.pay").replace("{fee}", formatCapPay(pay, lang))}
              </button>
              <button
                type="button"
                onClick={closeCap}
                className="mt-2 min-h-8 w-full text-[13px] leading-[18px] text-mk-sub underline underline-offset-2"
              >
                {t("claim.capPay.wait")}
              </button>
            </>
          ) : (
            <p className="mt-3 text-[13px] leading-[18px] text-mk-sub">{t("claim.capPay.auto")}</p>
          )}
          {state === "error" && (
            <p className="mt-2 text-[13px] leading-[18px] text-mk-danger">{t("claim.capPay.error")}</p>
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
        <p className="pr-10 mk-title text-mk-text">
          {t("pendingClaim.title")}
        </p>
        <p className="mt-2 text-[15px] leading-[22px] text-mk-sub">
          {t("pendingClaim.body")}
        </p>
        {runCount > 1 && (
          <p className="mt-1 text-center text-xs font-medium text-mk-orange-text">
            {[
              t("pendingClaim.runs").replace("{n}", String(runCount)),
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
            <div className="text-[13px] text-mk-sub">
              {t("pendingClaim.blocks")}
            </div>
          </div>
          <div>
            <div className="mk-num flex items-center justify-center gap-1 text-2xl text-mk-text">
              <MoveModeIcon mode={runMoveMode(next)} />
              {distLabel}
            </div>
            <div className="text-[13px] text-mk-sub">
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
          className="mk-small mt-2 min-h-8 w-full text-mk-sub underline underline-offset-2 disabled:opacity-60"
        >
          {t("pendingClaim.later")}
        </button>
      </div>
    </div>
  );
}
