"use client";

import { MkMore } from "@/app/MkMore";
import Link from "next/link";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";

/**
 * What a player caught by the 29 Oct 2026 outage sees first: their blocks
 * are back, their name has to be picked again, and nothing about their
 * account was broken into.
 */
export function RecoveryNotice({ onClose }: { onClose: () => void }) {
  const { t } = useLocale();
  const closeWith = (via: "cta" | "later" | "backdrop") => {
    track("recovery_notice_dismissed", { via });
    onClose();
  };
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
      onClick={() => closeWith("backdrop")}
    >
      <div
        className="mx-6 flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-mk-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mk-title text-center text-2xl">
          {t("recovery.title")}
        </h2>
        <MkMore
          variant="inline"
          line={t("recovery.name")}
          more={t("recovery.body")}
        />
        <Link
          href="/me"
          onClick={() => closeWith("cta")}
          className="mk-btn mk-btn-sm mt-1 px-6 text-center"
        >
          {t("recovery.cta")} →
        </Link>
        <button
          onClick={() => closeWith("later")}
          className="text-xs text-mk-sub underline"
        >
          {t("recovery.later")}
        </button>
      </div>
    </div>
  );
}
