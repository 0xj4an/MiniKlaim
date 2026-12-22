"use client";

import { Sheet } from "@/app/ChallengeBits";
import { Icon } from "@/app/Icon";
import { useLocale } from "@/lib/i18n";

/**
 * Shown once a first-time player taps Start before the phone has an accurate
 * fix: why blocks need open sky and what to do about it. Waiting is the
 * primary action; starting anyway is still one tap, as it is for everyone
 * else after the 12 s signal wait.
 *
 * The same sheet as the weekly challenge. The close X, the backdrop and
 * Escape all mean "wait".
 */
export function FirstRunCoach({
  accuracyM,
  onWait,
  onStartAnyway,
}: {
  /** The phone's current accuracy in metres, when it has reported one. */
  accuracyM: number | null;
  onWait: () => void;
  onStartAnyway: () => void;
}) {
  const { t } = useLocale();
  return (
    <Sheet
      open
      onClose={onWait}
      closeLabel={t("run.coach.wait")}
      labelledBy="first-run-coach-title"
      topGap={72}
    >
      <div className="flex flex-col items-center text-center">
        <span
          aria-hidden
          className="bg-mk-me-tint text-mk-orange-text flex h-12 w-12 items-center justify-center rounded-2xl"
        >
          <Icon name="pin" className="h-7 w-7" />
        </span>
        <h2
          id="first-run-coach-title"
          className="mk-title text-mk-text mt-3 text-[1.5rem] leading-tight text-balance"
        >
          {t("run.coach.title")}
        </h2>
        <p className="text-mk-sub mt-2 max-w-[19rem] text-[15px] leading-snug text-pretty">
          {t("run.coach.body")}
        </p>
        {accuracyM !== null && (
          <span className="bg-mk-well text-mk-sub mt-3 rounded-full px-3 py-1 text-[13px] leading-none font-semibold">
            {t("run.coach.now").replace("{m}", String(accuracyM))}
          </span>
        )}
        <button
          type="button"
          onClick={onWait}
          className="mk-btn mt-5 w-full px-4"
        >
          {t("run.coach.wait")}
        </button>
        <button
          type="button"
          onClick={onStartAnyway}
          className="mk-btn mk-btn-sm mk-btn-ghost mt-3 px-4"
        >
          {t("run.start.anyway")}
        </button>
      </div>
    </Sheet>
  );
}
