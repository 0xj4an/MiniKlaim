"use client";

import { useEffect, useState } from "react";
import { ProvePhone } from "@/app/ProvePhone";
import { pendingRef } from "@/lib/client/ref";
import { type ReferralCodeResult, submitReferralCode } from "@/lib/client/referral";
import { useLocale } from "@/lib/i18n";

/**
 * "Did someone invite you?": a new player types the inviter's @name when the
 * invite link did not survive the trip into MiniPay. Optional, never blocks
 * the name step. The server answers saved or not, one answer for every
 * refusal (unknown, own name, too late, already invited), so this shows one
 * error for all of them.
 */
export function InviteCodeField({
  address,
  collapsed = false,
}: {
  address: string;
  /**
   * Start as a link that opens the field. Right after the name step, two
   * name fields read as one: players typed their own or a wished-for name
   * (Design on the 0-of-42 saves, 2027-01-01).
   */
  collapsed?: boolean;
}) {
  const { t } = useLocale();
  const [opened, setOpened] = useState(!collapsed);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ReferralCodeResult | null>(null);
  const [savedName, setSavedName] = useState("");
  const [skipped, setSkipped] = useState(false);
  // A link that carries an inviter is sent on its own: no field then.
  const [hasLinkRef, setHasLinkRef] = useState(true);
  useEffect(() => {
    queueMicrotask(() => setHasLinkRef(pendingRef() !== null));
  }, []);

  if (skipped || (hasLinkRef && result?.kind !== "saved")) return null;

  if (!opened) {
    return (
      <button
        type="button"
        onClick={() => setOpened(true)}
        className="text-mk-orange-text mx-auto block w-fit py-2 text-[13px] underline"
      >
        {t("invite.code.open")}
      </button>
    );
  }

  if (result?.kind === "saved") {
    return (
      <p role="status" className="text-[13px] text-mk-guard-text">
        {t("invite.code.saved").replace("{name}", savedName)}
      </p>
    );
  }

  const send = async () => {
    const raw = code.trim();
    if (!raw || sending) return;
    setSending(true);
    const r = await submitReferralCode(address, raw);
    setSavedName(`@${raw.replace(/^@/, "").toLowerCase()}`);
    setResult(r);
    setSending(false);
  };

  const error =
    result?.kind === "not-saved"
      ? t("invite.code.notFound")
      : result?.kind === "rate-limited"
        ? t("invite.code.tooMany")
        : result?.kind === "error"
          ? t("invite.code.failed")
          : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="flex w-full max-w-sm flex-col gap-2"
    >
      <label htmlFor="invite-code" className="text-sm text-mk-sub">
        {t("invite.code.label")}
      </label>
      <div className="flex items-center gap-2">
        <input
          id="invite-code"
          type="text"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            if (result?.kind !== "rate-limited") setResult(null);
          }}
          placeholder={t("invite.code.placeholder")}
          disabled={sending}
          maxLength={24}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error !== null}
          aria-describedby="invite-code-help"
          className="min-w-0 flex-1 rounded-md border border-mk-line px-3 py-2 text-sm focus:border-mk-edge focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sending || !code.trim() || result?.kind === "rate-limited"}
          className="mk-btn mk-btn-sm mk-btn-ink min-w-36 shrink-0 px-3 whitespace-nowrap"
        >
          {t("invite.code.confirm")}
        </button>
      </div>
      <div id="invite-code-help" aria-live="polite" className="flex items-center gap-3 text-[13px]">
        {error && <span className="text-mk-danger">{error}</span>}
        <button
          type="button"
          onClick={() => setSkipped(true)}
          className="ml-auto text-mk-sub underline"
        >
          {t("invite.code.skip")}
        </button>
      </div>
      {result?.kind === "proof-needed" && (
        <ProvePhone replaced={result.replaced} onProven={() => setResult(null)} />
      )}
    </form>
  );
}
