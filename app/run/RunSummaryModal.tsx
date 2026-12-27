"use client";

import { MkMore } from "@/app/MkMore";
import { Icon } from "@/app/Icon";
import { withRef } from "@/lib/client/ref";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { track } from "@/lib/analytics";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import { createLogger } from "@/lib/logger";
import { formatSpeed } from "@/lib/map/geo";
import {
  type MoveMode,
  moveMode,
  moveModeLabelKey,
} from "@/lib/runs/moveMode";
import { BadgeArt } from "@/app/BadgeGroups";
import { fixedNumber, groupNumber } from "@/lib/formatNumber";
import { shareSheetOrCopy, shareTo } from "@/lib/client/share";
import { CrewInviteOffer } from "@/app/CrewPieces";
import { badgeCopy } from "@/lib/onchain/badgeArt";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import { isBadgeClaimPending } from "@/lib/wallet/claimInFlight";
import type { ClaimAllOutcome } from "@/lib/wallet/useClaimAll";
import { batchWithinFunds } from "@/lib/wallet/mintFailure";
import { useMintTokens } from "@/lib/wallet/useMintTokens";
import { ChallengeMovedNote } from "./ChallengeRunBits";
import { RunBreakdown } from "./RunBreakdown";
import type { LevelRange } from "@/lib/runs/levelRange";
import { StreakNote } from "./StreakNote";
import { STREAK_MIN_SERVER_METERS } from "@/lib/runs/streakMath";
import { emptyRunReason, shareKind, tooFastLine } from "@/lib/runs/runSummaryCopy";

const Confetti = dynamic(() => import("react-confetti"), { ssr: false });

const log = createLogger("ui:runSummary");

export type RunSummary = {
  /** The run's id: a shared run links to its own page, /r/<id>. */
  id?: string;
  durationMs: number;
  hexesClaimed: number;
  /** Hex strength: own blocks raised a level, others' blocks lowered. */
  hexesReinforced?: number;
  hexesDamaged?: number;
  /** Blocks the speed checks dropped, and the mode picked before Start. */
  hexesTooFast?: number;
  declaredMode?: string | null;
  /** Of `hexesClaimed`, the blocks taken from another player. */
  hexesStolen?: number;
  /** The levels the reinforced blocks reached, when the phone saw them. */
  reinforcedLevels?: LevelRange | null;
  /** The levels the attacked blocks were left at. */
  attackedLevels?: LevelRange | null;
  /** What the card shows: the larger of the phone's figure and the server's. */
  distanceMeters: number;
  /** The server's hex path, which is what the streak counts. */
  serverDistanceMeters?: number;
  /** The capture status the run finished in (lib/runs/captureStatus). */
  captureState?: string;
  /** The run's label from the server (the player's pick when they made one). */
  moveMode?: MoveMode | null;
  /** B104: the server granted this first run its start block. */
  firstCapture?: boolean;
  /** B093: the player's first run, which closes as its own moment. */
  firstRun?: boolean;
};

/** Badge 1, "First block": shown beside the count on a first run. */
const FIRST_BLOCK_BADGE = 1;

/**
 * Post-finish modal. Shows the blocks, and badges once they are known.
 * The wallet opens as soon as there are blocks. Share stays behind
 * success. A decline leaves Reclamar so they can retry.
 */
export function RunSummaryModal({
  summary,
  username,
  askName,
  address,
  onClose,
  onClaim,
}: {
  summary: RunSummary;
  username: string | null;
  /** The server said this wallet has no name yet (not just "no answer"). */
  askName: boolean;
  address: string | null;
  onClose: () => void;
  onClaim?: () => Promise<ClaimAllOutcome>;
}) {
  const { t, locale } = useLocale();
  const chainKey = useActiveChainKey();
  const [phase, setPhase] = useState<"idle" | "pending" | "done" | "capped" | "error">(
    "idle",
  );
  // Whether the relayer paid this claim, which the finish line says out loud.
  const [sponsored, setSponsored] = useState(false);
  const [deferred, setDeferred] = useState(false);
  // The relayer's tx is out but not mined within the wait (B084).
  const [confirming, setConfirming] = useState(false);
  // The NFTs are the player's own to buy, so the offer lives here with its
  // price and its signature count rather than waiting to be discovered in
  // the profile.
  const [nftDismissed, setNftDismissed] = useState(false);
  const {
    status: tokenStatus,
    state: mintState,
    affordable: mintAffordable,
    feeFunds,
    lastMinted,
    mint,
    mintFree,
    freeToday,
    reload: reloadTokens,
  } = useMintTokens((address as `0x${string}` | null) ?? null);
  const nftBatchUsd =
    tokenStatus?.quotes.find((q) => q.count === tokenStatus.nextBatch)?.usd ??
    null;
  const nftFit = tokenStatus
    ? batchWithinFunds(tokenStatus.nextBatch, nftBatchUsd, feeFunds)
    : 0;
  const [badgeIds, setBadgeIds] = useState<number[] | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);
  const totalSec = Math.max(0, Math.floor(summary.durationMs / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const timeLabel = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  const distLabel =
    summary.distanceMeters >= 1000
      ? `${fixedNumber(summary.distanceMeters / 1000, locale, 2)} km`
      : `${summary.distanceMeters} m`;
  const speedLabel = formatSpeed(summary.durationMs, summary.distanceMeters, locale);
  const mode = summary.moveMode ?? moveMode(summary.distanceMeters, totalSec);
  const hasBadges = (badgeIds?.length ?? 0) > 0;
  const reinforced = summary.hexesReinforced ?? 0;
  const damaged = summary.hexesDamaged ?? 0;
  const stolen = summary.hexesStolen ?? 0;
  const previewReady = badgeIds !== null;
  const firstRun = !!summary.firstRun;
  const firstWithBlocks = firstRun && summary.hexesClaimed > 0;
  // Beside the count on a first run, so the list below leaves it out.
  const listedBadgeIds = firstWithBlocks
    ? (badgeIds ?? []).filter((id) => id !== FIRST_BLOCK_BADGE)
    : (badgeIds ?? []);
  // Why the run captured nothing, and what there is to share (if anything).
  const emptyReason = emptyRunReason(summary.captureState);
  const tooFast = tooFastLine(summary);
  const sharing = shareKind({
    hexesClaimed: summary.hexesClaimed,
    badgeCount: badgeIds?.length ?? 0,
  });
  const caption = shareCaption(
    sharing,
    summary,
    badgeIds ?? [],
    timeLabel,
    distLabel,
    locale,
    t,
  );
  // Blocks are already known. Waiting on the badge list held the wallet
  // sheet behind a second copy of the same eligibility query.
  const canClaim =
    !!onClaim &&
    (summary.hexesClaimed > 0 || (previewReady && hasBadges));

  useEffect(() => {
    if (!address) {
      setBadgeIds([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) setBadgeIds((cur) => cur ?? []);
    }, 2000);
    void (async () => {
      try {
        const res = await fetch(
          `/api/users/${address.toLowerCase()}/badges?chain=${chainKey}&claimable=1`,
        );
        if (!res.ok) throw new Error(`status ${res.status}`);
        const data = (await res.json()) as { claimableIds?: number[] };
        const ids = (data.claimableIds ?? []).filter(
          (id) => !isBadgeClaimPending(id),
        );
        if (!cancelled) setBadgeIds(ids);
      } catch (e) {
        log.warn("claimable badges preview failed", {
          message: e instanceof Error ? e.message : String(e),
        });
        if (!cancelled) setBadgeIds([]);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [address, chainKey]);


  const trackedBadges = useRef(false);
  useEffect(() => {
    if (!badgeIds?.length || trackedBadges.current) return;
    trackedBadges.current = true;
    for (const id of badgeIds) {
      track("badge_unlocked", {
        badge_id: id,
        badge_name: badgeCopy(id, "en").name,
      });
    }
  }, [badgeIds]);

  const claim = async (via: "auto_finish" | "button") => {
    if (!onClaim || phase === "pending") return;
    track("run_summary_claim_tapped", {
      blocks: summary.hexesClaimed,
      via,
    });
    setPhase("pending");
    try {
      const outcome = await onClaim();
      if (outcome === "capped") {
        // Past today's free limit: nothing sent, no wallet. Closing this
        // sheet brings up the limit card with the price (PendingClaimPrompt).
        setPhase("capped");
        return;
      }
      if (outcome !== "failed") {
        setSponsored(outcome === "sponsored");
        setDeferred(outcome === "deferred");
        setConfirming(outcome === "confirming");
        setPhase("done");
        // This run's blocks only became mintable a moment ago.
        reloadTokens();
        // A deferred or still-confirming claim is calm, not a celebration:
        // nothing is on-chain yet.
        if (outcome !== "deferred" && outcome !== "confirming") {
          setShowConfetti(true);
          setTimeout(() => setShowConfetti(false), 5000);
        }
      } else {
        setPhase("error");
      }
    } catch {
      setPhase("error");
    }
  };

  const asked = useRef(false);
  useEffect(() => {
    if (!canClaim || asked.current) return;
    asked.current = true;
    void claim("auto_finish");
    // One sheet per finish. A decline retries from the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canClaim]);

  const claimLine =
    phase === "done" && deferred
      ? t("claim.deferred")
      : phase === "done" && confirming
      ? t("claim.confirming")
      : phase === "done"
      ? hasBadges
        ? t("run.summary.claimedBoth")
        : // Who paid is worth saying only when it was not the player: the
          // claim became free on 4 Nov 2026 and nothing on screen said so.
          sponsored
          ? t("run.summary.claimedFree")
          : t("run.summary.claimed")
      : phase === "capped"
        ? t("run.summary.capped")
        : phase === "error"
        ? t("pendingClaim.error")
        : hasBadges
          ? t("run.summary.claimBoth")
          : t("run.summary.claim");

  return (
    <>
      {showConfetti && (
        <Confetti
          width={typeof window !== "undefined" ? window.innerWidth : 300}
          height={typeof window !== "undefined" ? window.innerHeight : 600}
          recycle={false}
          numberOfPieces={200}
          gravity={0.3}
        />
      )}
      <div
        className="absolute inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
        onClick={
          phase === "done" || phase === "capped" || (previewReady && !canClaim)
            ? onClose
            : undefined
        }
      >
      {/* Three parts: the close button and the last button never move, and
          only the middle scrolls. As one scrolling column the sheet ran
          taller than the phone, and reaching "Done" scrolled the result
          off the top, cut in half (0xj4an, 23 Nov 2026). dvh where the
          browser has it: vh counts the space behind MiniPay's own bars. */}
      <div
        data-claim-sheet="finish"
        className="sheet-up relative flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-mk-surface text-left shadow-2xl sm:rounded-3xl"
        style={{ maxHeight: "90dvh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute top-1 right-1 z-10 flex h-11 w-11 items-center justify-center rounded-full text-mk-sub"
          aria-label="Close"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-1.5">
        {/* Title row, the run's mode at its right (left of the close). */}
        <div className="flex items-center justify-between gap-2 pr-10">
          <p className="mk-title text-[1.75rem] leading-none text-mk-text">
            {t(firstRun ? "run.summary.first.title" : "run.summary.header")}
          </p>
          {mode && (
            <Icon
              name={mode}
              title={t(moveModeLabelKey(mode))}
              className="h-6 w-6 text-mk-sub"
            />
          )}
        </div>
        {summary.hexesClaimed > 0 && (
          <div className="relative mt-2 flex items-end justify-between gap-3">
          <div className="flex flex-col">
            {phase === "done" && (
              <ClaimBurst count={summary.hexesClaimed} />
            )}
            <span
              className={`mk-num text-[4rem] leading-[0.9] text-mk-orange-text ${
                phase === "done" ? "claim-count" : ""
              }`}
            >
              {groupNumber(summary.hexesClaimed, locale)}
            </span>
            <span className="mt-1 text-[15px] leading-tight text-mk-sub">
              {t(
                summary.firstCapture && summary.hexesClaimed === 1
                  ? "run.summary.firstCapture"
                  : summary.hexesClaimed === 1
                    ? "run.summary.yours.one"
                    : "run.summary.yours",
              )}
              {/* "Your first block is yours" already names it. */}
              {firstWithBlocks &&
                !(summary.firstCapture && summary.hexesClaimed === 1) &&
                ` · ${badgeCopy(FIRST_BLOCK_BADGE, locale).name}`}
            </span>
          </div>
          {firstWithBlocks && (
            // The art only, its name sits under the count: the claim handles
            // the mint, so nothing here promises it.
            <BadgeArt id={FIRST_BLOCK_BADGE} unlocked size={56} />
          )}
          </div>
        )}
        {tooFast && (
          <p className="mt-2 text-[15px] leading-snug text-pretty text-mk-sub">
            {t(tooFast.key)
              .replace("{n}", groupNumber(tooFast.count, locale))
              .replace("{mode}", t(tooFast.modeKey).toLowerCase())}
          </p>
        )}
        {/* "Wait until your location is ready" is not why this one is empty. */}
        {firstRun && !(tooFast && !firstWithBlocks) && (
          <p className="mt-2.5 rounded-xl bg-mk-me-tint px-3 py-2.5 text-[15px] leading-snug text-mk-text">
            {t(
              firstWithBlocks
                ? "run.summary.first.hook"
                : "run.summary.first.hookEmpty",
            )}
          </p>
        )}
        {/* What the run did, a line per kind of thing: see RunBreakdown. */}
        <RunBreakdown
          blocks={summary.hexesClaimed}
          stolen={stolen}
          reinforced={reinforced}
          attacked={damaged}
          reinforcedLevels={summary.reinforcedLevels}
          attackedLevels={summary.attackedLevels}
        />
        {/* The run's own facts: three equal wells, 64 tall. */}
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          {(
            [
              [timeLabel, t("run.summary.time")],
              [distLabel, t("run.summary.dist")],
              [speedLabel.replace(" km/h", ""), t("run.summary.speed")],
            ] as const
          ).map(([value, label]) => (
            <div
              key={label}
              className="mk-well flex h-16 flex-col items-center justify-center px-1"
            >
              <span className="mk-num text-xl leading-none text-mk-text">
                {value}
              </span>
              <span className="mt-1 text-[13px] leading-none text-mk-sub">
                {label}
              </span>
            </div>
          ))}
        </div>
        {!firstRun && summary.hexesClaimed === 0 && previewReady && !hasBadges &&
          // The line above already says why, and "you did not move far
          // enough" would contradict it.
          !(tooFast && reinforced === 0 && damaged === 0) && (
          // A run that only reinforced, or only passed blocks already used
          // today, ends with no claim step, and players wrote in asking how
          // to claim (support, 12 Nov 2026). Say there is nothing to claim.
          emptyReason !== null &&
          reinforced === 0 &&
          damaged === 0 &&
          (emptyReason === "gps" || emptyReason === "repeat") ? (
            // Why on one line, what to do behind the tap (Design).
            <MkMore
              variant="inline"
              className="mt-1"
              line={t(`run.summary.empty.${emptyReason}Short`)}
              more={t(`run.summary.empty.${emptyReason}`)}
            />
          ) : (
            <p className="mt-2 text-[15px] leading-snug text-mk-sub">
              {emptyReason === null || reinforced > 0 || damaged > 0
                ? t("run.summary.nothingNew")
                : t(`run.summary.empty.${emptyReason}`)}
            </p>
          )
        )}
        <div className="mt-2.5 border-t border-mk-line">
        <StreakNote
          address={address}
          countedThisRun={
            summary.hexesClaimed > 0 ||
            reinforced > 0 ||
            damaged > 0 ||
            (summary.serverDistanceMeters ?? summary.distanceMeters) >=
              STREAK_MIN_SERVER_METERS
          }
        />
        <ChallengeMovedNote address={address} />
        </div>
        {listedBadgeIds.length > 0 && (
          // A bare "Ultra - Run 500 km total" row did not say what it was.
          <p className="mt-3 text-sm font-semibold text-mk-orange-text">
            {t(
              listedBadgeIds.length === 1
                ? "run.summary.badgeEarned"
                : "run.summary.badgesEarned",
            )}
          </p>
        )}
        {listedBadgeIds.length > 0 && (
          // The art at 56 with its name, three at most, then "+N".
          <ul className="mt-1.5 flex items-start gap-3">
            {listedBadgeIds.slice(0, 3).map((id, index) => (
              <li
                key={id}
                className={`flex w-[4.5rem] flex-col items-center gap-1 text-center ${
                  phase === "done" ? "claim-badge" : ""
                }`}
                style={
                  phase === "done"
                    ? { animationDelay: `${index * 70}ms` }
                    : undefined
                }
              >
                <BadgeArt id={id} unlocked size={56} />
                <span className="text-[13px] leading-tight font-semibold text-mk-text">
                  {badgeCopy(id, locale).name}
                </span>
              </li>
            ))}
            {listedBadgeIds.length > 3 && (
              <li className="flex h-14 items-center text-[15px] font-semibold text-mk-sub">
                +{listedBadgeIds.length - 3}
              </li>
            )}
          </ul>
        )}
        {(summary.hexesClaimed > 0 || hasBadges) && (
          <p
            className={`mt-2.5 flex items-center gap-1.5 text-[13px] leading-tight ${
              phase === "error" ? "text-mk-danger" : "text-mk-sub"
            }`}
          >
            {phase === "done" && (
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="h-4 w-4 shrink-0 text-mk-guard-text"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m5 12.5 4.5 4.500L19 7" />
              </svg>
            )}
            {claimLine}
          </p>
        )}
        {phase === "done" &&
          !nftDismissed &&
          tokenStatus?.enabled &&
          tokenStatus.recorded > 0 && (
            // One row: what it is, what it costs the player, and the two
            // answers. As a paragraph over two buttons it was the tallest
            // thing on the sheet.
            // Wraps: a long label ("Convertir 18 en NFT gratis") takes its own
            // line instead of squeezing the text into a cut column at 360 px.
            <div className="mk-well mt-2.5 flex flex-wrap items-center gap-2 py-2 pr-1 pl-3">
              <p className="min-w-0 flex-1 basis-36 text-[13px] leading-tight text-mk-sub">
                <span className="block text-sm font-semibold text-mk-text">
                  {t(
                    tokenStatus.recorded === 1
                      ? "run.summary.nftTitle.one"
                      : "run.summary.nftTitle",
                  ).replace(
                    "{count}",
                    groupNumber(tokenStatus.recorded, locale),
                  )}
                </span>
                {(() => {
                  // No balance for the fee: the relayer mints up to 100 a
                  // day. The summary only offered the paid mint, so a player
                  // with no fee money got a wallet refusal here (42 no_fee
                  // in 30 days to 23 Dec 2026) and never saw "free".
                  if (freeToday > 0) return t("me.nfts.freeNote");
                  if (nftFit < tokenStatus.nextBatch && nftBatchUsd != null) {
                    // Said before the wallet is asked: the balance is under
                    // the fee for this batch, so the wallet would refuse.
                    return t("run.summary.nftShort")
                      .replace("{funds}", (feeFunds ?? 0).toFixed(2))
                      .replace("{usd}", nftBatchUsd.toFixed(2));
                  }
                  const usd =
                    tokenStatus.plan?.usd ??
                    tokenStatus.quotes.find(
                      (q) => q.count === tokenStatus.nextBatch,
                    )?.usd ??
                    null;
                  return usd === null
                    ? t("run.summary.nftOfferNoPrice")
                    : t("run.summary.nftOffer").replace(
                        "{usd}",
                        usd.toFixed(2),
                      );
                })()}
                {freeToday === 0 &&
                  nftFit >= tokenStatus.nextBatch &&
                  (tokenStatus.plan?.signatures ?? 1) > 1 &&
                  ` ${t("run.summary.nftBatches").replaceAll(
                    "{signatures}",
                    String(tokenStatus.plan.signatures),
                  )}`}
              </p>
              <button
                type="button"
                className="mk-btn mk-btn-sm mk-btn-ink ml-auto shrink-0 px-3.5 disabled:opacity-60"
                disabled={
                  (freeToday === 0 && nftFit === 0) ||
                  mintState === "fetching-voucher" ||
                  mintState === "sending" ||
                  mintState === "confirming"
                }
                onClick={() => {
                  if (freeToday > 0) {
                    track("run_summary_nft_tapped", {
                      pending: tokenStatus.recorded,
                      signatures: 1,
                      free: freeToday,
                    });
                    void mintFree();
                    return;
                  }
                  const smaller = nftFit < tokenStatus.nextBatch;
                  track("run_summary_nft_tapped", {
                    pending: tokenStatus.recorded,
                    signatures: smaller ? 1 : (tokenStatus.plan?.signatures ?? 1),
                    ...(smaller ? { smaller: nftFit } : {}),
                  });
                  void mint(smaller ? nftFit : undefined);
                }}
              >
                {mintState === "fetching-voucher" || mintState === "sending"
                  ? t("me.nfts.minting")
                  : mintState === "confirming"
                    ? t("me.nfts.confirming")
                    : freeToday > 0
                      ? t(
                          freeToday === 1
                            ? "me.nfts.mintFree.one"
                            : "me.nfts.mintFree",
                        ).replace(
                          "{count}",
                          groupNumber(freeToday, locale),
                        )
                      : nftFit > 0 && nftFit < tokenStatus.nextBatch
                        ? t("run.summary.nftMintCount").replace(
                            "{count}",
                            groupNumber(nftFit, locale),
                          )
                        : t(
                            tokenStatus.recorded === 1
                              ? "run.summary.nftGo.one"
                              : "run.summary.nftGo",
                          )}
              </button>
              <button
                type="button"
                aria-label={t("run.summary.nftLater")}
                className="flex h-11 w-9 shrink-0 items-center justify-center text-mk-sub"
                onClick={() => {
                  track("run_summary_nft_skipped", {
                    pending: tokenStatus.recorded,
                  });
                  setNftDismissed(true);
                }}
              >
                <svg
                  aria-hidden
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}
        {/* What the tap came to. The row above went back to its label after a
            failure and said nothing, so a wallet that asked twice and then
            refused read as an app that did nothing (26 Nov 2026). */}
        {phase === "done" && !nftDismissed && tokenStatus?.enabled && (
          <>
            {mintState === "done" && lastMinted > 0 && (
              <p role="status" className="mt-1.5 text-[13px] leading-tight text-mk-guard-text">
                {t(
                  lastMinted === 1 ? "me.nfts.done.one" : "me.nfts.done",
                ).replace(
                  "{count}",
                  groupNumber(lastMinted, locale),
                )}
              </p>
            )}
            {mintState === "no_fee" && (
              <div role="status" className="mt-1.5 text-[13px] leading-tight text-mk-danger">
                <p>
                  {freeToday > 0
                    ? t("me.nfts.noFeeFree").replace(
                        "{count}",
                        groupNumber(freeToday, locale),
                      )
                    : t("me.nfts.noFee")}
                </p>
                {freeToday === 0 && mintAffordable !== null && (
                  <button
                    type="button"
                    className="mk-btn mk-btn-sm mk-btn-ink mt-1.5 px-3.5"
                    onClick={() => {
                      track("run_summary_nft_tapped", {
                        pending: tokenStatus.recorded,
                        signatures: 1,
                        smaller: mintAffordable,
                      });
                      void mint(mintAffordable);
                    }}
                  >
                    {t("run.summary.nftMintSome").replace(
                      "{count}",
                      groupNumber(mintAffordable, locale),
                    )}
                  </button>
                )}
              </div>
            )}
            {mintState === "refused" && (
              <p role="status" className="mt-1.5 text-[13px] leading-tight text-mk-warn-text">
                {t("me.nfts.refused")}
              </p>
            )}
            {mintState === "error" && (
              <p role="status" className="mt-1.5 text-[13px] leading-tight text-mk-danger">
                {t("me.nfts.error")}
              </p>
            )}
          </>
        )}
        {phase === "done" && nftDismissed && (
          <p className="mt-2.5 text-[13px] leading-tight text-mk-sub">
            {t("run.summary.nftSkipped")}
          </p>
        )}
        {/* A player with no name yet meets the ask here, on blocks they
            already hold, and only once the claim is settled: leaving the
            sheet mid-claim would strand it. */}
        {askName &&
          !username &&
          // A first run with no blocks has none to put a name on yet.
          !(firstRun && summary.hexesClaimed === 0) &&
          (phase === "done" || (previewReady && !canClaim)) && (
          <div className="mk-well mt-2.5 flex items-center justify-between gap-3 px-3 py-2">
            <p className="min-w-0 text-[13px] leading-snug text-mk-sub">
              {t("run.summary.nameless")}
            </p>
            <Link
              href="/me"
              className="mk-btn mk-btn-sm mk-btn-ghost shrink-0 px-3"
            >
              {t("run.summary.nameCta")}
            </Link>
          </div>
        )}
        {(phase === "done" || firstWithBlocks) && shareNote && (
          <p className="mt-2.5 text-[13px] leading-tight text-mk-sub">
            {shareNote}
          </p>
        )}
        {phase === "done" && summary.hexesClaimed > 0 && (
          <CrewInviteOffer
            address={address}
            username={username}
            surface="run_summary"
          />
        )}
        {phase === "done" && caption && !firstWithBlocks && (
          // The word and the three places on one line. The narrowest phones
          // drop the word: the names say what the buttons are.
          <div className="mt-2.5 flex items-center gap-2">
            <span className="hidden shrink-0 text-sm font-medium text-mk-sub min-[350px]:block">
              {t("run.summary.share")}
            </span>
            <button
              type="button"
              aria-label={`${t("run.summary.share")} X`}
              onClick={() =>
                void shareClaim("x", caption, username, t, setShareNote)
              }
              className="mk-btn mk-btn-sm mk-btn-ghost w-11 shrink-0 px-0"
            >
              X
            </button>
            <button
              type="button"
              onClick={() =>
                void shareClaim("facebook", caption, username, t, setShareNote)
              }
              className="mk-btn mk-btn-sm mk-btn-ghost min-w-0 flex-1 px-1"
            >
              Facebook
            </button>
            <button
              type="button"
              onClick={() =>
                void shareClaim("instagram", caption, username, t, setShareNote)
              }
              className="mk-btn mk-btn-sm mk-btn-ghost min-w-0 flex-1 px-1"
            >
              Instagram
            </button>
          </div>
        )}
        </div>
        <div
          className="shrink-0 px-4 pt-2.5"
          style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
        >
          {phase === "done" || phase === "capped" ? (
            <button onClick={onClose} className="mk-btn w-full px-4">
              {t("run.summary.done")}
            </button>
          ) : canClaim ? (
            <button
              onClick={() => claim("button")}
              disabled={phase === "pending"}
              className="mk-btn w-full px-4 disabled:opacity-70"
            >
              {phase === "pending"
                ? t("run.summary.claiming")
                : firstWithBlocks
                  ? t("run.summary.first.claim")
                  : t("pendingClaim.cta")}
            </button>
          ) : previewReady ? (
            <button onClick={onClose} className="mk-btn w-full px-4">
              {t(
                firstRun && summary.hexesClaimed === 0
                  ? "run.summary.first.again"
                  : "run.summary.done",
              )}
            </button>
          ) : null}
          {firstWithBlocks && caption && (
            // B093: share on the first run goes through the system sheet
            // first, like the crew invite (B016-share), so it reaches
            // WhatsApp. One button, before and after the claim.
            <button
              type="button"
              onClick={() =>
                void shareFirstRun(caption, username, t, setShareNote)
              }
              className="mk-btn mk-btn-ghost mt-2 w-full px-4"
            >
              {t("run.summary.first.share")}
            </button>
          )}
        </div>
      </div>
    </div>
    </>
  );
}

const BURST = [
  { x: -56, y: -46 },
  { x: 52, y: -50 },
  { x: -28, y: -58 },
  { x: 24, y: -62 },
  { x: -8, y: -70 },
  { x: 40, y: -36 },
  { x: -44, y: -28 },
];

function ClaimBurst({ count }: { count: number }) {
  return (
    <>
      <span className="claim-plus pointer-events-none absolute top-0 left-1/2 font-mono text-2xl font-bold text-mk-orange-text">
        +{count}
      </span>
      {BURST.map((spot, i) => (
        <span
          key={i}
          aria-hidden
          className="claim-hex pointer-events-none absolute top-4 left-1/2 h-3 w-3 bg-mk-orange"
          style={{
            clipPath:
              "polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)",
            ["--dx" as string]: `${spot.x}px`,
            ["--dy" as string]: `${spot.y}px`,
            animationDelay: `${i * 40}ms`,
          }}
        />
      ))}
    </>
  );
}

type ShareCaption = {
  text: string;
  kind: "blocks" | "badges";
  /** Path the post links to: the run's page, which carries its picture. */
  path: string | null;
};

/**
 * What the share buttons post, or null when the run has nothing worth
 * sharing (see shareKind). A run that only collected badges talks about the
 * badges, never about "0 blocks". Time and distance go in only when the run
 * covered some distance: "00:12 - 0 m route" on a block captured standing
 * still reads as the game not working.
 */
function shareCaption(
  kind: "blocks" | "badges" | "none",
  summary: RunSummary,
  badgeIds: number[],
  timeLabel: string,
  distLabel: string,
  locale: "en" | "es",
  t: (key: TranslationKey) => string,
): ShareCaption | null {
  if (kind === "none") return null;
  if (kind === "badges") {
    const text =
      badgeIds.length === 1
        ? t("run.share.badge.one").replace("{name}", badgeCopy(badgeIds[0], locale).name)
        : t("run.share.badge.many").replace("{n}", String(badgeIds.length));
    return { text, kind, path: null };
  }
  const captured =
    summary.hexesClaimed === 1
      ? t("run.share.text.one")
      : t("run.share.text.many").replace("{n}", String(summary.hexesClaimed));
  const head = `${captured} ${t("run.share.text.suffix")}`;
  // A block taken from someone is the event of a run, so the post says it.
  const stolen = Math.min(summary.hexesStolen ?? 0, summary.hexesClaimed);
  const stole =
    stolen > 0
      ? ` ${t(
          stolen === 1 ? "run.share.text.stolen.one" : "run.share.text.stolen",
        ).replace("{n}", String(stolen))}`
      : "";
  const route =
    summary.distanceMeters > 0
      ? ` ${t("run.share.text.route")
          .replace("{dist}", distLabel)
          .replace("{time}", timeLabel)}`
      : "";
  const text = `${head}${stole}${route}`;
  return { text, kind, path: summary.id ? `/r/${summary.id}` : null };
}

async function shareFirstRun(
  caption: ShareCaption,
  username: string | null,
  t: (key: TranslationKey) => string,
  setNote: (note: string | null) => void,
): Promise<void> {
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://www.miniklaim.fun";
  const url = caption.path
    ? `${origin}${caption.path}`
    : username
      ? `${origin}/p/${username}`
      : origin;
  // No await before the sheet: navigator.share needs the tap.
  const pending = shareSheetOrCopy(caption.text, withRef(url, username));
  track("share_button_pressed", {
    surface: "run_summary_first",
    channel: "sheet",
    kind: caption.kind,
  });
  const method = await pending;
  track("share_result", { surface: "run_summary_first", channel: "sheet", method });
  if (method === "copied") {
    setNote(t("me.share.copiedPaste"));
    window.setTimeout(() => setNote(null), 3000);
  }
}

async function shareClaim(
  channel: "x" | "facebook" | "instagram",
  caption: ShareCaption | null,
  username: string | null,
  t: (key: TranslationKey) => string,
  setNote: (note: string | null) => void,
): Promise<void> {
  if (!caption) return;
  track("share_button_pressed", {
    surface: "run_summary",
    channel,
    kind: caption.kind,
  });
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://www.miniklaim.fun";
  // A run links to its own page, whose preview is a picture of the run
  // (app/r/[id]/opengraph-image). Badges link to the profile, as before.
  const url = caption.path
    ? `${origin}${caption.path}`
    : username
      ? `${origin}/p/${username}`
      : origin;
  const method = await shareTo(channel, caption.text, withRef(url, username));
  track("share_result", { surface: "run_summary", channel, method });
  if (method === "copied" || (method === "intent" && channel === "instagram")) {
    setNote(t("me.share.copiedPaste"));
    window.setTimeout(() => setNote(null), 3000);
  } else if (method === "none") {
    setNote(null);
  }
}
