"use client";

import { MkMore } from "@/app/MkMore";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CloseButton } from "@/app/CloseButton";
import { knownWalletAddress, track } from "@/lib/analytics";
import { readSupportContext } from "@/lib/client/supportContext";
import { useLocale } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18nDict";
import {
  APP_VERSION,
  isDescriptionValid,
  isEmailValid,
  SUPPORT_MAX_CHARS,
  SUPPORT_MIN_CHARS,
  SUPPORT_SCREENSHOT_MAX_BYTES,
  SUPPORT_TOPICS,
  type SupportTopic,
  sendErrorInfo,
  supportMailto,
  supportFormMissing,
  type SupportMissing,
} from "@/lib/supportMail";
import { useWallet } from "@/lib/wallet/useWallet";
import { BADGE_IDS_WITH_ART, badgeCopy } from "@/lib/onchain/badgeArt";

/** Topics where a picture of the screen usually settles it. */
const SCREENSHOT_TOPICS: readonly SupportTopic[] = ["start", "badges", "other"];
/** Where each field that can block a send sits, to bring it into view. */
const FIELD_IDS: Record<SupportMissing, string> = {
  topic: "support-topic",
  description: "support-text",
  email: "support-email",
  screenshot: "support-shot",
};
/** Topics answered by the FAQ more often than by a person. */
const FAQ_TOPICS: readonly SupportTopic[] = ["howto", "challenge"];

const EMAIL_KEY = "miniklaim.support.email";

function readSavedEmail(): string {
  try {
    return window.localStorage.getItem(EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveEmail(email: string) {
  try {
    window.localStorage.setItem(EMAIL_KEY, email);
  } catch {
    // Private mode or blocked storage: the player just types it again next time.
  }
}

/**
 * Contact support. Opens an in-app form (topic, a required description, a reply
 * email and an optional screenshot) that posts to /api/support. The wallet,
 * device and app version are added for the player. The support address is no
 * longer shown as link text: players copied it and sent empty emails.
 */
export function SupportLink({
  className,
  label,
  openFromUrl = false,
}: {
  className?: string;
  /** Link text; defaults to "Contact support". */
  label?: string;
  /**
   * Open the form on load when the URL has ?support (the direct link
   * miniklaim.fun/support redirects to /about?support=1).
   */
  openFromUrl?: boolean;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!openFromUrl) return;
    if (new URLSearchParams(window.location.search).has("support")) {
      track("support_form_opened", { source: "direct_link" });
      setOpen(true);
    }
  }, [openFromUrl]);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          track("support_form_opened", {});
          setOpen(true);
        }}
      >
        {label ?? t("support.link.contact")}
      </button>
      {open &&
        createPortal(<SupportForm onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

type Status = "idle" | "sending" | "sent" | "error" | "rate_limited";

function SupportForm({ onClose }: { onClose: () => void }) {
  const { t, locale } = useLocale();
  const { address: connected } = useWallet();
  // Not connected on this page is common (the form opens from /about); the
  // wallet this browser was identified as is still the player's.
  const address = connected ?? knownWalletAddress();
  const [topic, setTopic] = useState<SupportTopic | null>(null);
  const [text, setText] = useState("");
  const [email, setEmail] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [website, setWebsite] = useState("");
  const [touched, setTouched] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  // The topic's one question. Reset when the topic changes.
  const [detail, setDetail] = useState("");
  const [ticket, setTicket] = useState<string | null>(null);
  const [emailed, setEmailed] = useState(false);
  const pickTopic = (id: SupportTopic) => {
    if (id !== topic) setDetail("");
    setTopic(id);
  };
  const showShot = topic !== null && SCREENSHOT_TOPICS.includes(topic);
  const badgeLocale = locale === "es" ? "es" : "en";

  useEffect(() => {
    setEmail(readSavedEmail());
  }, []);

  const screenshotTooBig =
    showShot && screenshot !== null && screenshot.size > SUPPORT_SCREENSHOT_MAX_BYTES;
  const missing = supportFormMissing({ topic, text, email, screenshotTooBig });
  const topicMissing = touched && topic === null;

  const topicLabel = topic ? t(`support.topic.${topic}` as TranslationKey) : undefined;
  const fallbackHref = supportMailto({
    subject: t("support.subject"),
    prompt: t("support.body"),
    description: text,
    topicLabel,
    wallet: address,
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
    locale,
    // The link shows only after a failed send.
    context: status === "error" ? readSupportContext() : null,
  });

  async function send() {
    if (status === "sending") return;
    setTouched(true);
    if (missing.length > 0 || !topic) {
      // The button stays tappable so a tap always answers: mark the fields
      // and bring the first one into view (#562 hid them behind a disabled
      // button, and tickets stopped arriving with no event to show why).
      track("support_failed", {
        status: -1,
        reason: "incomplete",
        missing: missing.join(","),
        screenshot: showShot && screenshot !== null,
      });
      const first = document.getElementById(FIELD_IDS[missing[0] ?? "topic"]);
      first?.scrollIntoView({ block: "center", behavior: "smooth" });
      // The topic group takes focus itself (tabIndex -1): a screen reader
      // reads its label and the red line, and no chip looks picked.
      first?.focus({ preventScroll: true });
      return;
    }
    setStatus("sending");
    const body = new FormData();
    body.set("topic", topic);
    body.set("description", text.trim());
    body.set("email", email.trim());
    body.set("wallet", address ?? "");
    body.set("locale", locale);
    body.set("appVersion", APP_VERSION);
    body.set("context", JSON.stringify(readSupportContext()));
    body.set("website", website);
    if (detail.trim()) body.set("detail", detail.trim());
    const withShot = showShot && screenshot !== null;
    if (withShot) body.set("screenshot", screenshot);
    try {
      const res = await fetch("/api/support", { method: "POST", body });
      if (res.ok) {
        saveEmail(email.trim());
        const sent = (await res.json().catch(() => ({}))) as { ticket?: string; autoReply?: boolean };
        track("support_sent", {
          topic,
          chars: text.trim().length,
          screenshot: screenshot !== null,
          has_wallet: Boolean(address),
          ticket: sent.ticket ?? "unknown",
        });
        setTicket(sent.ticket ?? null);
        setEmailed(sent.autoReply === true);
        setStatus("sent");
        return;
      }
      track("support_failed", { status: res.status, screenshot: withShot });
      setStatus(res.status === 429 ? "rate_limited" : "error");
    } catch (err) {
      // No answer at all: say what threw, so the next case can be told
      // apart (offline, aborted, a body the browser refused to send).
      track("support_failed", {
        status: 0,
        screenshot: withShot,
        screenshot_kb: withShot ? Math.round(screenshot.size / 1024) : undefined,
        online: typeof navigator !== "undefined" ? navigator.onLine : undefined,
        ...sendErrorInfo(err),
      });
      setStatus("error");
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="support-form-title"
        className="relative max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-mk-surface p-6 text-left shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <CloseButton onClick={onClose} className="absolute top-3 right-3" />
        <p id="support-form-title" className="pr-8 mk-title text-mk-text">
          {status === "sent" ? t("support.form.sentTitle") : t("support.form.title")}
        </p>

        {status === "sent" ? (
          <>
            <p className="mt-3 text-sm text-mk-sub">
              {t("support.form.sentBody").replace("{email}", email.trim())}
            </p>
            {ticket && (
              <p className="mt-2 text-sm font-semibold text-mk-text">
                {t(emailed ? "support.form.ticket" : "support.form.ticketOnly").replace("{id}", ticket)}
              </p>
            )}
            <button
              type="button"
              onClick={onClose}
              className="mk-btn mk-btn-ink mt-5 w-full px-6"
            >
              {t("support.form.done")}
            </button>
          </>
        ) : (
          <>
            <p id="support-topic-label" className="mt-4 text-sm font-medium text-mk-sub">
              {t("support.form.topic")}
            </p>
            {/* Above the chips, not below: on a phone the line under eight
                chips sat off screen, and one player tapped Send six times
                without seeing why (missing=topic, 2026-12-26). */}
            {topicMissing && (
              <p id="support-topic-missing" className="mt-1 text-xs font-semibold text-mk-danger">
                {t("support.form.topicMissing")}
              </p>
            )}
            <div
              id={FIELD_IDS.topic}
              role="radiogroup"
              aria-labelledby="support-topic-label"
              aria-describedby={topicMissing ? "support-topic-missing" : undefined}
              aria-invalid={topicMissing}
              tabIndex={-1}
              className={`mt-2 flex flex-wrap gap-2 outline-none ${
                topicMissing ? "-m-2 rounded-2xl border-2 border-mk-danger p-1.5" : ""
              }`}
            >
              {SUPPORT_TOPICS.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={topic === id}
                  onClick={() => pickTopic(id)}
                  className={`min-h-11 rounded-full border px-3 text-[13px] font-semibold ${
                    topic === id
                      ? "border-mk-edge bg-mk-ink text-mk-on-ink"
                      : "border-mk-line bg-mk-surface text-mk-sub"
                  }`}
                >
                  {t(`support.topic.${id}` as TranslationKey)}
                </button>
              ))}
            </div>

            {topic !== null && FAQ_TOPICS.includes(topic) && (
              <div className="mt-4 rounded-2xl bg-mk-well px-4 py-3">
                <p className="text-[13px] font-semibold text-mk-text">
                  {t(topic === "howto" ? "support.faq.howto.q" : "support.faq.challenge.q")}
                </p>
                <p className="mt-1 text-[13px] leading-snug text-mk-sub">
                  {t(topic === "howto" ? "support.faq.howto.a" : "support.faq.challenge.a")}
                </p>
                <p className="mt-2 text-[13px] text-mk-sub">{t("support.faq.still")}</p>
              </div>
            )}

            {topic === "start" && (
              <fieldset className="mt-4">
                <legend className="text-sm font-medium text-mk-sub">
                  {t("support.q.mapLoaded")}
                </legend>
                <div role="radiogroup" className="mt-2 flex gap-2">
                  {(["yes", "no"] as const).map((v) => {
                    const value = `Map loaded: ${v}`;
                    return (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={detail === value}
                        onClick={() => setDetail(value)}
                        className={`min-h-11 rounded-full border px-4 text-[13px] font-semibold ${
                          detail === value
                            ? "border-mk-ink bg-mk-ink text-mk-on-ink"
                            : "border-mk-line bg-mk-surface text-mk-sub"
                        }`}
                      >
                        {t(v === "yes" ? "support.q.yes" : "support.q.no")}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {topic === "claim" && (
              <p className="mt-4 text-[13px] leading-snug text-mk-sub">
                {t("support.q.lastRun")}
              </p>
            )}

            {topic === "wallet" && (
              <>
                <label htmlFor="support-detail" className="mt-4 block text-sm font-medium text-mk-sub">
                  {t("support.q.linkFrom")}
                </label>
                <input
                  id="support-detail"
                  type="text"
                  value={detail}
                  onChange={(e) => setDetail(e.target.value)}
                  maxLength={200}
                  placeholder={t("support.q.linkFromHint")}
                  className="mt-2 w-full rounded-lg border border-mk-line p-3 text-sm text-mk-text focus:border-mk-edge focus:outline-none"
                />
              </>
            )}

            {topic === "badges" && (
              <>
                <label htmlFor="support-detail" className="mt-4 block text-sm font-medium text-mk-sub">
                  {t("support.q.whichBadge")}
                </label>
                <select
                  id="support-detail"
                  value={detail}
                  onChange={(e) => setDetail(e.target.value)}
                  className="mt-2 min-h-11 w-full rounded-lg border border-mk-line bg-mk-surface px-3 text-sm text-mk-text focus:border-mk-edge focus:outline-none"
                >
                  <option value="">{t("support.q.pick")}</option>
                  {BADGE_IDS_WITH_ART.map((id) => (
                    <option key={id} value={`Badge ${id} (${badgeCopy(id, "en").name})`}>
                      {badgeCopy(id, badgeLocale).name}
                    </option>
                  ))}
                </select>
              </>
            )}

            <label htmlFor="support-text" className="mt-4 block text-sm font-medium text-mk-sub">
              {t("support.form.describe")}
            </label>
            <textarea
              id={FIELD_IDS.description}
              aria-invalid={touched && !isDescriptionValid(text)}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => setTouched(true)}
              rows={4}
              minLength={SUPPORT_MIN_CHARS}
              maxLength={SUPPORT_MAX_CHARS}
              placeholder={t("support.form.placeholder")}
              className="mt-2 w-full rounded-lg border border-mk-line p-3 text-sm text-mk-text focus:border-mk-edge focus:outline-none"
            />
            {touched && !isDescriptionValid(text) && (
              <p className="mt-1 text-xs text-mk-danger">{t("support.form.min")}</p>
            )}

            <label htmlFor="support-email" className="mt-4 block text-sm font-medium text-mk-sub">
              {t("support.form.email")}
            </label>
            <input
              id={FIELD_IDS.email}
              aria-invalid={touched && !isEmailValid(email)}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => setTouched(true)}
              placeholder="you@example.com"
              className="mt-2 w-full rounded-lg border border-mk-line p-3 text-sm text-mk-text focus:border-mk-edge focus:outline-none"
            />
            {touched && !isEmailValid(email) && (
              <p className="mt-1 text-xs text-mk-danger">{t("support.form.emailInvalid")}</p>
            )}

            {showShot && (
            <>
            <p className="mt-4 text-sm font-medium text-mk-sub">
              {t("support.form.screenshot")}
            </p>
            <input
              id={FIELD_IDS.screenshot}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setScreenshot(e.target.files?.[0] ?? null)}
              className="sr-only"
            />
            <label
              htmlFor="support-shot"
              className="mk-btn mk-btn-ghost mt-2 flex w-full cursor-pointer items-center justify-center px-4"
            >
              {t("support.form.attach")}
            </label>
            {screenshot && (
              <p className="mt-1 truncate text-xs text-mk-sub">{screenshot.name}</p>
            )}
            {screenshotTooBig && (
              <p className="mt-1 text-xs text-mk-danger">{t("support.form.screenshotTooBig")}</p>
            )}
            </>
            )}

            <p className="mt-4 text-[13px] wrap-anywhere text-mk-sub">
              {address
                ? t("support.form.wallet").replace("{address}", address)
                : t("support.form.noWallet")}
            </p>

            {/* Honeypot for bots; hidden from players and screen readers. */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              className="absolute -left-[9999px] h-0 w-0 opacity-0"
            />

            <MkMore
              variant="note"
              className="mt-2"
              line={t("support.form.noteShort")}
              more={t("support.form.note")}
            />

            {status === "error" && (
              <p className="mt-3 text-xs text-mk-danger">
                {t("support.form.error")}{" "}
                <a href={fallbackHref} className="underline">
                  {t("support.form.fallback")}
                </a>
              </p>
            )}
            {status === "rate_limited" && (
              <p className="mt-3 text-xs text-mk-danger">{t("support.form.rateLimited")}</p>
            )}

            {touched && missing.length > 0 && (
              <p role="alert" className="mt-3 text-xs text-mk-danger">
                {t("support.form.incomplete")}
              </p>
            )}

            <button
              type="button"
              onClick={send}
              // Keep focus where it is: a blur here would show the field hints
              // mid-tap, push the button down and lose the click.
              onMouseDown={(e) => e.preventDefault()}
              disabled={status === "sending"}
              className="mk-btn mt-4 w-full px-6 disabled:opacity-40"
            >
              {status === "sending" ? t("support.form.sending") : t("support.form.send")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
