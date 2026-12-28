"use client";

import { useEffect, useState } from "react";
import { CloseButton } from "@/app/CloseButton";
import { Icon, type IconName } from "@/app/Icon";
import { UsernameBlock } from "@/app/me/UsernameBlock";
import { track } from "@/lib/analytics";
import { withSrc } from "@/lib/client/ref";
import {
  INVITE_DESTS,
  type InviteDest,
  hasShareSheet,
  sendInvite,
  startInvite,
} from "@/lib/client/share";
import { crewInviteText } from "@/lib/crew/inviteText";
import { crewInviteUrl, withCountRule } from "@/lib/crew/view";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import type { UseUser } from "@/lib/wallet/useUser";

export type InviteSurface = "home" | "me" | "run_summary" | "challenge_win";

const DEST_ICON: Record<InviteDest, IconName> = {
  wa: "whatsapp",
  tg: "telegram",
  x: "xLogo",
  fb: "facebook",
  copy: "copy",
};

const DEST_LABEL: Record<InviteDest, TranslationKey> = {
  wa: "invite.dest.wa",
  tg: "invite.dest.tg",
  x: "invite.dest.x",
  fb: "invite.dest.fb",
  copy: "invite.dest.copy",
};

/**
 * Our own invite sheet (B016-share-3), for browsers with no navigator.share
 * (the Android MiniPay WebView): one button per app, each opening it with the
 * invite ready, plus Copy link (Design spec design/invite-home). With no
 * name yet it first shows the name step, the same one /me has; once the name
 * is saved the sheet goes straight on to inviting. Where a system sheet
 * exists, that step ends on one Invite button instead, since navigator.share
 * needs a fresh tap.
 */
export function InviteSheet({
  username,
  userInfo,
  surface,
  onClose,
  forcePicker = false,
}: {
  username: string | null;
  /** Needed only when the player may have no name yet (Home). */
  userInfo?: UseUser;
  surface: InviteSurface;
  onClose: () => void;
  /** The system sheet already failed: show ours even where it exists. */
  forcePicker?: boolean;
}) {
  const { t } = useLocale();
  const [picker, setPicker] = useState(forcePicker || !hasShareSheet());
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);

  const link = (name: string) => crewInviteUrl(window.location.origin, name);

  const pick = async (dest: InviteDest, name: string) => {
    // No await before this: window.open needs the tap.
    const method = await sendInvite(dest, crewInviteText(t, name, dest), link(name));
    track("crew_invite_tapped", { surface, action: "dest", dest, method });
    if (dest === "copy") {
      if (method === "copied") setCopied(true);
      else setManual(withSrc(link(name), "copy"));
    }
  };

  const systemInvite = async (name: string) => {
    const method = await startInvite(crewInviteText(t, name), link(name));
    track("crew_invite_tapped", { surface, action: "invite", method, share_api: true });
    if (method === "sheet") onClose();
    else setPicker(true);
  };

  const shown = (name: string) => {
    // The link as the friend will see it, without the scheme and query.
    const u = new URL(link(name));
    return `${u.host}${u.pathname}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-sheet-title"
        className="relative w-full max-w-md rounded-t-[24px] border-t-2 border-mk-edge bg-mk-surface px-4 pt-[18px] text-left text-mk-text"
        style={{ paddingBottom: "calc(22px + env(safe-area-inset-bottom))" }}
        onClick={(e) => e.stopPropagation()}
      >
        {copied && (
          <div
            role="status"
            className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+12px)] flex justify-center"
          >
            <span className="rounded-full bg-mk-text px-4 py-2 text-[13px] font-semibold text-mk-bg shadow-lg">
              {t("invite.copied")}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <h2 id="invite-sheet-title" className="mk-title text-[1.5rem] leading-tight">
            {username ? t("invite.sheet.title") : t("invite.name.title")}
          </h2>
          <CloseButton onClick={onClose} label={t("invite.close")} className="shrink-0" />
        </div>
        {!username ? (
          <div className="mt-1 flex flex-col">
            <p className="mb-3 text-sm text-pretty text-mk-sub">{t("invite.name.body")}</p>
            {userInfo && <UsernameBlock userInfo={userInfo} inCard />}
          </div>
        ) : (
          <>
            <div className="mt-3 rounded-[14px] bg-mk-well px-3.5 py-3 text-sm leading-5">
              {crewInviteText(t, username)}
              <div className="mt-1 font-semibold break-all text-mk-orange-text">{shown(username)}</div>
            </div>
            {!picker ? (
              <button
                type="button"
                onClick={() => void systemInvite(username)}
                className="mk-btn mt-4 w-full px-4"
              >
                {t("crew.invite")}
              </button>
            ) : (
              <div className="mt-4 flex justify-between">
                {INVITE_DESTS.map((dest) => (
                  <button
                    key={dest}
                    type="button"
                    onClick={() => void pick(dest, username)}
                    className="group flex w-[60px] flex-col items-center gap-1.5 text-mk-text"
                  >
                    <span className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-mk-edge bg-mk-surface shadow-[0_3px_0_var(--mk-drop)] group-active:translate-y-[2px] group-active:shadow-[0_1px_0_var(--mk-drop)]">
                      <Icon name={DEST_ICON[dest]} className="h-[26px] w-[26px]" />
                    </span>
                    <span className="text-center text-[13px] leading-[14px] font-semibold">
                      {t(DEST_LABEL[dest])}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {manual && (
              <div className="mt-3 rounded-xl bg-mk-well p-2 text-[13px]">
                <p className="text-mk-sub">{t("crew.copy.manual")}</p>
                <input
                  readOnly
                  value={manual}
                  onFocus={(e) => e.currentTarget.select()}
                  className="mt-1 w-full rounded-lg bg-mk-bg px-2 py-1 font-mono text-[13px] text-mk-text"
                  aria-label={t("crew.copy.manual")}
                />
              </div>
            )}
            <p className="mt-3.5 text-center text-[13px] text-mk-sub">
              {withCountRule(t("crew.counts.hint"))}.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
