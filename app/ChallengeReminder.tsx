"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CloseButton } from "@/app/CloseButton";
import { HexAlert } from "@/app/Hex";
import { track } from "@/lib/analytics";
import {
  type EntryStanding,
  reminderDue,
  reminderKey,
} from "@/lib/challenges/standing";
import { useLocale } from "@/lib/i18n";

/**
 * A player who paid the challenge entry and does not hold its badges yet is
 * not in the draw, and nothing told them so. This says it once every twelve
 * hours while the challenge is open, with the one thing to do about it.
 *
 * Sits under the pending-claim prompt (z-40 against its z-50): claiming a
 * run is often exactly what earns the missing badges.
 */
export function ChallengeReminder({
  challengeId,
  standing,
  total,
  closesLabel,
  missions = false,
}: {
  challengeId: string;
  standing: Exclude<EntryStanding, { state: "in" }>;
  total: number;
  closesLabel: string;
  /** The challenge has missions of the week, not only badges: other words. */
  missions?: boolean;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let due = true;
    try {
      due = reminderDue(localStorage.getItem(reminderKey(challengeId)), Date.now());
      if (due) localStorage.setItem(reminderKey(challengeId), String(Date.now()));
    } catch {
      // No storage (private mode): show it; it is one tap to close.
    }
    if (!due) return;
    setOpen(true);
    track("challenge_reminder_shown", {
      challenge: challengeId,
      state: standing.state,
      missing: standing.missing,
    });
    // Once per mount: a refresh of the card must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challengeId]);

  if (!open) return null;

  const act = (action: "go" | "later") => {
    track("challenge_reminder_action", { challenge: challengeId, action });
    setOpen(false);
  };
  const claim = standing.state === "claim";
  const one = standing.missing === 1;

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
          label={t("challenge.reminder.later")}
          className="absolute top-3 right-3"
        />
        <p className="flex items-center justify-center gap-2 px-8 text-center text-base font-bold text-zinc-900">
          <HexAlert className="h-[18px] w-5 shrink-0 text-amber-700" />
          {t("challenge.reminder.title")}
        </p>
        <p className="mt-2 text-center text-sm text-zinc-600">
          {t(
            missions
              ? one
                ? "challenge.reminder.bodyMissions.one"
                : "challenge.reminder.bodyMissions"
              : one
                ? "challenge.reminder.body.one"
                : "challenge.reminder.body",
          )
            .replace("{n}", String(standing.missing))
            .replace("{m}", String(total))}
        </p>
        <p className="mt-2 text-center text-sm font-medium text-zinc-900">
          {t(
            claim
              ? one
                ? "challenge.reminder.claim.one"
                : "challenge.reminder.claim"
              : missions
                ? one
                  ? "challenge.reminder.runMissions.one"
                  : "challenge.reminder.runMissions"
                : one
                  ? "challenge.reminder.run.one"
                  : "challenge.reminder.run",
          )}
        </p>
        <p className="mt-1 text-center text-xs text-zinc-500">
          {t("challenge.endsAt").replace("{date}", closesLabel)}
        </p>
        <Link
          href={claim ? "/me" : "/run"}
          onClick={() => act("go")}
          className="mk-btn mk-btn-reto mt-5 w-full"
        >
          {t(
            claim
              ? one
                ? "challenge.reminder.ctaClaim.one"
                : "challenge.reminder.ctaClaim"
              : "challenge.reminder.ctaRun",
          )}
        </Link>
      </div>
    </div>
  );
}
