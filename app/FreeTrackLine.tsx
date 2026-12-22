"use client";

import { useEffect, useRef } from "react";
import { HexCheck, HexRing } from "@/app/Hex";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";

/**
 * The free weekly track for this challenge week (B060), as GET
 * /api/challenges/current returns it under `player.free` (Onchain, #599).
 * Null for a week that does not count (before w54, or no missions).
 */
export type FreeTrack = {
  /** This week finished so far. Null: the runs or badges could not be read. */
  weekDone: boolean | null;
  /** Reviewed weeks completed, what badges 95-99 read. Null: unknown. */
  weeksCompleted: number | null;
  /** Weeks built but not reviewed by Trust & Safety yet. */
  awaitingReview: number | null;
  /** The next badge tier, or null past the last (or unknown). */
  next: { id: number; weeks: number; left: number } | null;
};

const TIER_KEYS = {
  95: "free.tier.95",
  96: "free.tier.96",
  97: "free.tier.97",
  98: "free.tier.98",
  99: "free.tier.99",
} as const;

function once(key: string): boolean {
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, "1");
    return true;
  } catch {
    return true;
  }
}

/**
 * Two short lines under the missions, inside the card: where the player
 * stands on the free track, and (while entries are open and they have not
 * entered) that their missions count for both and the entry only adds the
 * draw. No tap, no wallet step (spec section 3). Never says "same as paid".
 */
export function FreeTrackLine({
  challengeId,
  free,
  closed,
  showBoth,
}: {
  challengeId: string;
  free: FreeTrack;
  closed: boolean;
  /** Entries open and not entered: say the missions count for both. */
  showBoth: boolean;
}) {
  const { t } = useLocale();
  const { weekDone, next, awaitingReview, weeksCompleted } = free;

  const seen = useRef(false);
  useEffect(() => {
    if (seen.current) return;
    seen.current = true;
    track("free_track_progress_viewed", {
      challenge: challengeId,
      week_done: weekDone,
      weeks: weeksCompleted,
    });
    if (weekDone && once(`mk_free_done_${challengeId}`)) {
      track("free_track_completed", { challenge: challengeId });
    }
    // A tier just reached: the completed count sits exactly on a tier.
    const tier = [1, 4, 12, 26, 52].indexOf(weeksCompleted ?? -1);
    if (tier >= 0 && once(`mk_free_tier_${95 + tier}`)) {
      track("free_track_tier_unlocked", { id: 95 + tier });
    }
  }, [challengeId, weekDone, weeksCompleted]);

  // Weeks as the player will see them once reviews land: reviewed, plus
  // built and waiting, plus this open week when it is already finished.
  const projected =
    weeksCompleted === null
      ? null
      : weeksCompleted + (awaitingReview ?? 0) + (weekDone && !closed ? 1 : 0);
  const tierName = next ? t(TIER_KEYS[next.id as keyof typeof TIER_KEYS] ?? "free.tier.95") : null;
  const tierAfterReview =
    !!next && projected !== null && projected >= next.weeks;
  const toTier =
    next && tierName && projected !== null
      ? tierAfterReview
        ? t("free.tierAfterReview").replace("{name}", tierName)
        : t("free.toTier")
            .replace("{n}", String(projected))
            .replace("{weeks}", String(next.weeks))
            .replace("{name}", tierName)
      : null;

  const head =
    weekDone === true
      ? t(closed ? "free.counted" : "free.doneSoFar")
      : closed
        ? null
        : t("free.finish");

  return (
    <div className="mk-well flex flex-col gap-1 px-3 py-2.5 text-left">
      {head && (
        <p className="flex items-start gap-2 text-[13px] leading-snug font-semibold text-mk-text">
          {weekDone ? (
            <HexCheck className="mt-0.5 h-[16px] w-[18px] shrink-0 text-mk-guard-text" />
          ) : (
            <HexRing className="mt-0.5 h-[16px] w-[18px] shrink-0 text-mk-sub" />
          )}
          <span>
            {head}
            {toTier && <span className="font-normal text-mk-sub"> {toTier}</span>}
          </span>
        </p>
      )}
      {!!awaitingReview && awaitingReview > 0 && !tierAfterReview && (
        <p className="text-[12px] leading-snug text-mk-sub">{t("free.review")}</p>
      )}
      {showBoth && !closed && (
        <p className="text-[12px] leading-snug text-mk-sub">{t("free.both")}</p>
      )}
    </div>
  );
}
