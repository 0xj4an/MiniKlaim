"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/app/Icon";
import { track } from "@/lib/analytics";
import { withSrc } from "@/lib/client/ref";
import { hasShareSheet, inviteByWhatsApp, shareTo } from "@/lib/client/share";
import { crewInviteUrl } from "@/lib/crew/view";
import { useCrew } from "@/lib/crew/useCrew";
import { useLocale } from "@/lib/i18n";
import { useUser } from "@/lib/wallet/useUser";

type Surface = "me" | "run_summary" | "challenge_win";

/**
 * Crew v1 invite pieces (B016), shared by the /me card, the run summary and
 * the challenge win sheet. Invite opens the phone's share sheet where there
 * is one, else WhatsApp with the message ready (B016-share-2: the Android
 * MiniPay WebView has no sheet), and only without either does it copy the
 * link and say so. If
 * even the copy fails, the link is shown so it can be copied by hand,
 * instead of nothing happening. Post on X opens X's composer (or the share
 * sheet when the WebView blocks it). The link carries ?ref= and &src=.
 */
export function CrewInviteButtons({
  username,
  surface,
  compact = false,
}: {
  username: string;
  surface: Surface;
  /** One small primary button only (run summary, challenge sheet). */
  compact?: boolean;
}) {
  const { t } = useLocale();
  const [toast, setToast] = useState(false);
  // The link itself, when neither the sheet nor the clipboard worked.
  const [manual, setManual] = useState<string | null>(null);

  const link = () => crewInviteUrl(window.location.origin, username);
  // Without a share sheet Invite opens WhatsApp, so the button says so. Read
  // after mount: the server render has no navigator.
  const [toWhatsApp, setToWhatsApp] = useState(false);
  useEffect(() => setToWhatsApp(!hasShareSheet()), []);

  const invite = async () => {
    // No await before this: window.open and the share sheet need the tap.
    const sheet = hasShareSheet();
    const method = await inviteByWhatsApp(t("crew.invite.text"), link());
    track("crew_invite_tapped", { surface, action: "invite", method, share_api: sheet });
    if (method === "copied") {
      setToast(true);
      window.setTimeout(() => setToast(false), 2000);
    } else if (method === "none") {
      setManual(withSrc(link(), "other"));
    }
  };

  const post = async () => {
    // shareTo opens the window first, inside the tap; no await before it.
    const method = await shareTo("x", t("crew.post.text"), link());
    track("crew_invite_tapped", { surface, action: "x", method });
    if (method === "copied") {
      setToast(true);
      window.setTimeout(() => setToast(false), 2000);
    }
  };

  return (
    <>
      <div className={compact ? "flex shrink-0" : "flex gap-2"}>
        <button
          type="button"
          onClick={() => void invite()}
          className={
            compact
              ? "mk-btn mk-btn-sm shrink-0 px-4"
              : "mk-btn mk-btn-sm min-w-0 flex-1 px-3"
          }
        >
          {toWhatsApp ? (
            <span className="inline-flex items-center justify-center gap-1.5">
              <Icon name="whatsapp" className="h-4 w-4" />
              {t("crew.invite")}
            </span>
          ) : (
            t("crew.invite")
          )}
        </button>
        {!compact && (
          <button
            type="button"
            onClick={() => void post()}
            className="mk-btn mk-btn-sm mk-btn-ghost min-w-0 flex-1 px-3"
          >
            {t("crew.post")}
          </button>
        )}
      </div>
      {toast && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4"
          // Bottom centre, 12 px above the nav (56 px tall plus its edge).
          style={{ bottom: "calc(3.5rem + 1.5px + 12px + env(safe-area-inset-bottom))" }}
        >
          <span className="rounded-full bg-mk-text px-4 py-2 text-[13px] font-semibold text-mk-bg shadow-lg">
            {t("crew.copied")}
          </span>
        </div>
      )}
      {manual && (
        <div role="status" className="mt-2 rounded-xl bg-mk-surface p-2 text-[13px]">
          <p className="text-mk-sub">{t("crew.copy.manual")}</p>
          <input
            readOnly
            value={manual}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1 w-full rounded-lg bg-mk-bg px-2 py-1 font-mono text-[12px] text-mk-text"
            aria-label={t("crew.copy.manual")}
          />
        </div>
      )}
    </>
  );
}

/**
 * The quiet ask after a good moment (a run with 1+ block, a challenge win):
 * one line and the Invite button, never a popup. Drawn only when crews are
 * open to this player (GET /api/crew answered) and the player has a name to
 * put in the link.
 */
export function CrewInviteOffer({
  address,
  username,
  surface,
}: {
  address: string | null | undefined;
  username: string | null | undefined;
  surface: Exclude<Surface, "me">;
}) {
  const { t } = useLocale();
  const { data } = useCrew(username ? address : null);
  if (!username || !data) return null;
  return (
    <div className="mk-well mt-2.5 flex items-center justify-between gap-3 px-3 py-2">
      <p className="min-w-0 text-left text-[13px] leading-snug text-mk-sub">
        {t("crew.offer")}
      </p>
      <CrewInviteButtons username={username} surface={surface} compact />
    </div>
  );
}

/** The crew ask on the challenge win screen, for the winner's own wallet. */
export function WinnerCrewOffer({ address }: { address: string | null | undefined }) {
  const { user } = useUser(address ?? null);
  return (
    <div className="w-full">
      <CrewInviteOffer
        address={address}
        username={user?.username ?? null}
        surface="challenge_win"
      />
    </div>
  );
}
