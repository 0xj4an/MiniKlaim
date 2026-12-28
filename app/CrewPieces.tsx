"use client";

import { useState } from "react";
import { Icon } from "@/app/Icon";
import { InviteSheet, type InviteSurface } from "@/app/InviteSheet";
import { track } from "@/lib/analytics";
import { hasShareSheet, shareTo, startInvite } from "@/lib/client/share";
import { crewInviteText } from "@/lib/crew/inviteText";
import { crewInviteUrl } from "@/lib/crew/view";
import { useCrew } from "@/lib/crew/useCrew";
import { useLocale } from "@/lib/i18n";
import { type UseUser, useUser } from "@/lib/wallet/useUser";

type Surface = Exclude<InviteSurface, "home">;

/**
 * Invite, the same on every surface (B016-share-3). Chosen by what the
 * browser can do: where navigator.share exists the system sheet opens with
 * every app; where it does not (Android MiniPay) our own sheet opens, with
 * WhatsApp, Telegram, X, Facebook and Copy link. A player with no name
 * gets the name step in that sheet first (Home only). The link carries
 * ?ref= and &src=.
 */
function useInvite(surface: InviteSurface, userInfo?: UseUser) {
  const { t } = useLocale();
  // null: closed. "picker": our sheet; "name": the name step first.
  const [open, setOpen] = useState<null | "picker" | "name">(null);
  // The system sheet failed where it exists: ours, without trying it again.
  const [failed, setFailed] = useState(false);

  const invite = async (username: string | null) => {
    const sheet = hasShareSheet();
    if (!username) {
      track("crew_invite_tapped", { surface, action: "invite", method: "name", share_api: sheet });
      setOpen("name");
      return;
    }
    // No await before this: the share sheet needs the tap.
    const method = await startInvite(
      crewInviteText(t, username),
      crewInviteUrl(window.location.origin, username),
    );
    track("crew_invite_tapped", { surface, action: "invite", method, share_api: sheet });
    if (method === "picker") {
      setFailed(sheet);
      setOpen("picker");
    }
  };

  const sheetFor = (username: string | null) =>
    open && (
      <InviteSheet
        username={username}
        userInfo={userInfo}
        surface={surface}
        forcePicker={failed}
        onClose={() => {
          setOpen(null);
          setFailed(false);
        }}
      />
    );

  return { invite, sheetFor };
}

/**
 * Crew v1 invite pieces (B016), shared by the /me card, the run summary and
 * the challenge win sheet: Invite (see useInvite) and, on /me, Post on X,
 * which opens X's composer (or the share sheet when the WebView blocks it).
 */
export function CrewInviteButtons({
  username,
  surface,
  compact = false,
  bare = false,
}: {
  username: string;
  surface: Surface;
  /** One small primary button only (run summary, challenge sheet). */
  compact?: boolean;
  /** Quiet, with its icon, filling its column (run summary). */
  bare?: boolean;
}) {
  const { t } = useLocale();
  const [toast, setToast] = useState(false);
  const { invite, sheetFor } = useInvite(surface);

  const link = () => crewInviteUrl(window.location.origin, username);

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
          onClick={() => void invite(username)}
          className={
            bare
              ? "mk-btn mk-btn-sm mk-btn-ghost w-full gap-1.5 px-2"
              : compact
              ? "mk-btn mk-btn-sm shrink-0 px-4"
              : "mk-btn mk-btn-sm min-w-0 flex-1 px-3"
          }
        >
          {bare && <Icon name="personAdd" className="h-[18px] w-[18px]" strokeWidth={2.2} />}
          {t("crew.invite")}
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
      {sheetFor(username)}
    </>
  );
}

/**
 * Invite on Home, next to Capture (B016-share-3). Shown to every signed-in
 * player: with no name the tap opens the name step, then the invite.
 */
export function HomeInviteButton({
  userInfo,
  className,
}: {
  userInfo: UseUser;
  className: string;
}) {
  const { t } = useLocale();
  const username = userInfo.user?.username ?? null;
  const { invite, sheetFor } = useInvite("home", userInfo);
  return (
    <>
      <button type="button" onClick={() => void invite(username)} className={className}>
        <Icon name="personAdd" className="h-[22px] w-[22px]" strokeWidth={2.2} />
        {t("crew.invite")}
      </button>
      {sheetFor(username)}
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
  bare = false,
}: {
  address: string | null | undefined;
  username: string | null | undefined;
  surface: Exclude<Surface, "me">;
  /** The button alone, as wide as its column. */
  bare?: boolean;
}) {
  const { t } = useLocale();
  const { data } = useCrew(username ? address : null);
  if (!username || !data) return null;
  if (bare) return <CrewInviteButtons username={username} surface={surface} compact bare />;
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
