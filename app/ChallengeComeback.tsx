"use client";

import { useEffect, useState } from "react";
import { CloseButton } from "@/app/CloseButton";
import { track } from "@/lib/analytics";
import { comebackKey } from "@/lib/challenges/comeback";
import { useLocale } from "@/lib/i18n";

/**
 * A player who paid an earlier weekly challenge and is not in this one hears
 * about it once per challenge on this device, with the pool and the close.
 * The button opens the challenge card, where the entry button and the
 * approval explanation already are: no second entry flow.
 *
 * Same overlay as ChallengeReminder (z-40, under the pending-claim prompt).
 * The two never meet: that one is for entrants, this one for non-entrants.
 */
export function ChallengeComeback({
  challengeId,
  poolLabel,
  closesLabel,
  onEnter,
}: {
  challengeId: string;
  poolLabel: string;
  closesLabel: string;
  onEnter: () => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let due = true;
    try {
      due = !localStorage.getItem(comebackKey(challengeId));
      if (due) localStorage.setItem(comebackKey(challengeId), String(Date.now()));
    } catch {
      // No storage (private mode): show it; it is one tap to close.
    }
    if (!due) return;
    setOpen(true);
    track("challenge_comeback_shown", { challenge: challengeId });
    // Once per mount: a refresh of the card must not reopen it.
  }, [challengeId]);

  if (!open) return null;

  const act = (action: "enter" | "later") => {
    track("challenge_comeback_action", { challenge: challengeId, action });
    setOpen(false);
    if (action === "enter") onEnter();
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onClick={() => act("later")}
    >
      <div
        className="relative w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <CloseButton
          onClick={() => act("later")}
          label={t("challenge.comeback.later")}
          className="absolute top-3 right-3"
        />
        <p className="px-8 text-center text-base font-bold text-zinc-900">
          {t("challenge.comeback.title")}
        </p>
        <p className="mt-2 text-center text-sm text-zinc-600">
          {t("challenge.comeback.body")
            .replace("{pool}", poolLabel)
            .replace("{date}", closesLabel)}
        </p>
        <button
          type="button"
          onClick={() => act("enter")}
          className="mt-5 block w-full rounded-full bg-violet-700 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-violet-800"
        >
          {t("challenge.comeback.cta")}
        </button>
      </div>
    </div>
  );
}
