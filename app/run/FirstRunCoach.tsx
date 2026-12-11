"use client";

import { CloseButton } from "@/app/CloseButton";
import { useLocale } from "@/lib/i18n";

/**
 * Shown once a first-time player taps Start before the phone has an accurate
 * fix: why blocks need open sky and what to do about it. Waiting is the
 * primary action; starting anyway is still one tap, as it is for everyone
 * else after the 12 s signal wait.
 *
 * Same overlay as ChallengeReminder (z-40, bottom sheet on phones). The close
 * X and the backdrop mean "wait".
 */
export function FirstRunCoach({
  onWait,
  onStartAnyway,
}: {
  onWait: () => void;
  onStartAnyway: () => void;
}) {
  const { t } = useLocale();
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onClick={onWait}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-run-coach-title"
        className="relative w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <CloseButton
          onClick={onWait}
          label={t("run.coach.wait")}
          className="absolute top-3 right-3"
        />
        <p
          id="first-run-coach-title"
          className="px-8 text-center text-base font-bold text-zinc-900"
        >
          {t("run.coach.title")}
        </p>
        <p className="mt-2 text-center text-sm text-zinc-600">
          {t("run.coach.body")}
        </p>
        <button
          type="button"
          onClick={onWait}
          className="mt-5 block w-full rounded-full bg-violet-700 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-violet-800"
        >
          {t("run.coach.wait")}
        </button>
        <button
          type="button"
          onClick={onStartAnyway}
          className="mt-2 block w-full px-4 py-2 text-center text-sm font-medium text-zinc-600"
        >
          {t("run.start.anyway")}
        </button>
      </div>
    </div>
  );
}
