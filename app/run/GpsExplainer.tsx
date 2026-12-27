"use client";

import { MkMore } from "@/app/MkMore";
import { useLocale } from "@/lib/i18n";

/**
 * Shown once per device before the browser asks for location. The button is
 * the user gesture that fires the permission prompt, which MiniPay iOS also
 * needs (see the eager primer in page.tsx).
 */
export function GpsExplainer({ onAllow }: { onAllow: () => void }) {
  const { t } = useLocale();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gps-explainer-title"
        className="w-full max-w-sm rounded-2xl bg-mk-surface p-6 text-left shadow-2xl"
      >
        <p
          id="gps-explainer-title"
          className="mk-title text-mk-text"
        >
          {t("run.gps.explain.title")}
        </p>
        <MkMore
          variant="inline"
          className="mt-2"
          line={t("run.gps.explain.bodyShort")}
          more={t("run.gps.explain.body")}
        />
        <p className="mt-2 text-sm text-mk-sub">
          {t("run.gps.explain.privacy")}
        </p>
        <p className="mt-2 text-xs text-mk-sub">
          {t("run.gps.explain.next")}
        </p>
        <button
          type="button"
          onClick={onAllow}
          className="mk-btn mt-5 w-full px-6"
        >
          {t("run.gps.explain.allow")}
        </button>
      </div>
    </div>
  );
}
