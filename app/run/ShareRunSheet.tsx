"use client";

import { useEffect, useRef, useState } from "react";
import { CloseButton } from "@/app/CloseButton";
import { Icon, type IconName } from "@/app/Icon";
import { track } from "@/lib/analytics";
import {
  canSharePicture,
  hasShareSheet,
  type RunShareChannel,
  sharePicture,
  shareTo,
} from "@/lib/client/share";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import { createLogger } from "@/lib/logger";

const log = createLogger("ui:shareRun");

const TILE: Record<
  Exclude<RunShareChannel, "sheet">,
  { icon: IconName; label: TranslationKey }
> = {
  x: { icon: "xLogo", label: "invite.dest.x" },
  whatsapp: { icon: "whatsapp", label: "invite.dest.wa" },
  telegram: { icon: "telegram", label: "invite.dest.tg" },
  facebook: { icon: "facebook", label: "invite.dest.fb" },
  instagram: { icon: "instagram", label: "run.share.dest.ig" },
  copy: { icon: "copy", label: "invite.dest.copy" },
};

/**
 * Where to share a finished run. Facebook and Instagram give a web page no
 * link that opens their iPhone app with a post ready, so a button with their
 * name there only opened the system menu (0xj4an, 27 Dec 2026). Where that
 * menu exists one button says so and hands it the run's picture, which is
 * what Instagram takes. Where it does not (the Android MiniPay WebView) each
 * app keeps its own button.
 */
export function ShareRunSheet({
  text,
  url,
  picture,
  kind,
  surface,
  onClose,
}: {
  text: string;
  url: string;
  /** The run's picture, same origin. Null when only badges are shared. */
  picture: string | null;
  kind: "blocks" | "badges";
  surface: "run_summary" | "run_summary_first";
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<File | null>(null);
  const menu = hasShareSheet();
  const tiles = menu
    ? (["whatsapp", "telegram", "x", "copy"] as const)
    : (["whatsapp", "telegram", "x", "facebook", "instagram"] as const);

  // Fetched before the tap: navigator.share must run inside it.
  useEffect(() => {
    if (!menu || !picture) return;
    let cancelled = false;
    void fetch(picture)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`status ${r.status}`))))
      .then((blob) => {
        const next = new File([blob], "miniklaim-run.png", { type: "image/png" });
        if (!cancelled && canSharePicture(next)) file.current = next;
      })
      .catch((e: unknown) =>
        log.warn("run picture not ready to share", {
          message: e instanceof Error ? e.message : String(e),
        }),
      );
    return () => {
      cancelled = true;
    };
  }, [menu, picture]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const share = async (channel: RunShareChannel) => {
    // No await before the share call: it needs the tap.
    const pending =
      channel === "sheet" && file.current
        ? sharePicture(file.current, text, url)
        : shareTo(channel, text, url).then((method) => ({ method, paste: false }));
    track("share_button_pressed", { surface, channel, kind });
    const { method, paste } = await pending;
    track("share_result", { surface, channel, method });
    if (channel === "copy") setNote(t(method === "copied" ? "invite.copied" : "run.share.failed"));
    else if (channel === "instagram") setNote(method === "copied" ? t("run.share.igPaste") : method === "none" ? t("run.share.failed") : null);
    else if (method === "copied" || paste) setNote(t("me.share.copiedPaste"));
    else setNote(method === "none" ? t("run.share.failed") : null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-run-title"
        className="relative w-full max-w-md rounded-t-[24px] border-t-2 border-mk-edge bg-mk-surface px-4 pt-[18px] text-left text-mk-text"
        style={{ paddingBottom: "calc(22px + env(safe-area-inset-bottom))" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="share-run-title" className="mk-title text-[1.5rem] leading-tight">
            {t("run.share.title")}
          </h2>
          <CloseButton onClick={onClose} label={t("invite.close")} className="shrink-0" />
        </div>
        <div className="mt-4 flex justify-between">
          {tiles.map((channel) => (
            <button
              key={channel}
              type="button"
              onClick={() => void share(channel)}
              className="group flex w-[62px] flex-col items-center gap-1.5 text-mk-text"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-mk-edge bg-mk-surface shadow-[0_3px_0_var(--mk-drop)] group-active:translate-y-[2px] group-active:shadow-[0_1px_0_var(--mk-drop)]">
                <Icon name={TILE[channel].icon} className="h-[26px] w-[26px]" />
              </span>
              <span className="text-center text-[13px] leading-[14px] font-semibold">
                {t(TILE[channel].label)}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void share(menu ? "sheet" : "copy")}
          className="mk-btn mk-btn-ghost mt-4 w-full px-4"
        >
          <Icon name={menu ? "share" : "copy"} className="h-5 w-5" strokeWidth={2.2} />
          {t(menu ? "run.share.more" : "invite.dest.copy")}
        </button>
        {note && (
          <p role="status" className="mt-3 text-center text-[13px] leading-[18px] text-mk-sub">
            {note}
          </p>
        )}
      </div>
    </div>
  );
}
