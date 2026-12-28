"use client";

import { MkMore } from "@/app/MkMore";
import { useEffect, useRef, useState } from "react";
import { ProvePhone } from "@/app/ProvePhone";
import { track } from "@/lib/analytics";
import { withRef, withSrc } from "@/lib/client/ref";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import {
  suggestUsername,
  type UsernameIssue,
  usernameIssue,
} from "@/lib/users/usernameRules";
import type { UseUser } from "@/lib/wallet/useUser";

// The name form, shared by /me and the Home invite sheet (moved out of
// app/me/page.tsx, which may only export the page).
function CopyProfileLink({ username }: { username: string }) {
  const [copied, setCopied] = useState(false);
  const { t } = useLocale();

  async function onShare() {
    if (typeof window === "undefined") return;
    track("share_button_pressed", { surface: "profile" });
    const url = withRef(`${window.location.origin}/p/${username}`, username);
    // No "@username" in the text: on X that would mention whoever holds
    // that handle there. The link carries the name.
    const text = t("me.share.text");
    if (typeof navigator !== "undefined" && "share" in navigator) {
      try {
        await navigator.share({ title: "MiniKlaim", text, url: withSrc(url, "wa") });
        return;
      } catch {
        // user cancelled or share unsupported, fall through to copy
      }
    }
    try {
      await navigator.clipboard.writeText(withSrc(url, "other"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard error
    }
  }

  return (
    <button
      onClick={onShare}
      className="text-mk-sub underline hover:text-mk-sub"
    >
      {copied ? t("me.share.copied") : t("me.share.button")}
    </button>
  );
}

function usernameIssueText(
  t: (key: TranslationKey) => string,
  issue: UsernameIssue,
): string {
  switch (issue.kind) {
    case "space":
      return t("me.username.err.space");
    case "symbol":
      return t("me.username.err.symbol").replace(
        "{chars}",
        issue.chars.map((c) => `"${c}"`).join(" "),
      );
    case "caps":
      return t("me.username.err.caps");
    case "long":
      return t("me.username.err.long").replace("{n}", String(issue.n));
    case "short":
      return t("me.username.err.short");
  }
}

export function UsernameBlock({
  userInfo,
  inCard = false,
}: {
  userInfo: UseUser;
  /** B093: the name card under the map has its own title and copy. */
  inCard?: boolean;
}) {
  const { user, isLoading, status, retry, setUsername } = userInfo;
  const { t } = useLocale();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Name taken: one short line, the wallet and what to do behind the tap.
  const [takenBy, setTakenBy] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  // Set when the server wants this phone proven before a rename (B063c).
  const [proof, setProof] = useState<{ replaced: boolean } | null>(null);
  // The rule is checked 300 ms after the last keystroke, on what was typed
  // then; "too short" waits for blur or Save.
  const [checked, setChecked] = useState("");
  const [final, setFinal] = useState(false);
  const checkTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (checkTimer.current !== null) window.clearTimeout(checkTimer.current);
    },
    [],
  );
  const issue = checked ? usernameIssue(checked, { final }) : null;
  const suggestion = issue ? suggestUsername(checked) : null;
  const issueText = issue ? usernameIssueText(t, issue) : null;

  function typed(raw: string, now = false) {
    // Capitals are not an error: the field lowercases as the player types.
    const value = raw.toLowerCase();
    setInput(value);
    setFinal(false);
    if (error) setError(null);
    if (checkTimer.current !== null) window.clearTimeout(checkTimer.current);
    if (now) {
      setChecked(value);
      return;
    }
    checkTimer.current = window.setTimeout(() => setChecked(value), 300);
  }

  if (isLoading) {
    return <p className="text-sm text-mk-sub">{t("common.loading")}</p>;
  }
  if (status === "unknown" && !user?.username) {
    // The server never answered: this may be a named player, so no
    // first-name form until it does.
    return (
      <div className="flex flex-col items-center gap-2">
        <p className="text-sm text-mk-sub">{t("me.username.unknown")}</p>
        <button type="button" onClick={retry} className="mk-btn mk-btn-sm mk-btn-ghost px-4">
          {t("me.username.retry")}
        </button>
      </div>
    );
  }
  if (status !== "known" && !user?.username) return null;
  if (user?.username && !isEditing) {
    return (
      <div className="flex flex-col items-center gap-1">
        <p className="mk-title text-[1.75rem]">
          <span className="text-mk-sub">@</span>
          <span>{user.username}</span>
        </p>
        <div className="flex items-center gap-4 text-[13px]">
          <button
            onClick={() => {
              setInput(user.username ?? "");
              setChecked("");
              setFinal(false);
              setError(null);
              setIsEditing(true);
            }}
            className="py-1 text-mk-sub underline"
          >
            {t("me.username.edit")}
          </button>
          <CopyProfileLink username={user.username} />
        </div>
      </div>
    );
  }

  async function onSave() {
    if (!input.trim()) return;
    const trimmed = input.trim();
    // The whole rule, "too short" included, before anything is sent.
    if (usernameIssue(trimmed, { final: true })) {
      if (checkTimer.current !== null) window.clearTimeout(checkTimer.current);
      setChecked(trimmed);
      setFinal(true);
      return;
    }
    setIsSaving(true);
    setError(null);
    setProof(null);
    const isFirstTime = !user?.username;
    const result = await setUsername(trimmed);
    setIsSaving(false);
    if (result.ok) {
      if (isFirstTime) {
        track("username_picked", {
          length: trimmed.length,
          is_first_time: true,
        });
      } else {
        track("username_changed", { length: trimmed.length });
      }
      setInput("");
      setIsEditing(false);
    } else {
      if (result.proofNeeded) setProof({ replaced: !!result.replaced });
      setTakenBy(
        result.takenBy !== undefined ? result.takenBy || "0x…" : null,
      );
      setError(
        result.takenBy !== undefined
          ? t("me.username.taken").replace("{wallet}", result.takenBy || "0x…")
          : result.proofNeeded
            ? t("me.username.proofNeeded")
            : result.status === 400
              ? t("me.username.invalid")
              : t("me.username.err.server"),
      );
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
      className={`flex flex-col gap-2 ${inCard ? "items-start" : "items-center"}`}
    >
      {!inCard && (
        <p className="text-sm text-mk-sub">
          {user?.username ? t("me.username.change") : t("me.username.pick")}
        </p>
      )}
      <div className={`flex items-center gap-2 ${inCard ? "w-full" : ""}`}>
        <input
          type="text"
          value={input}
          onChange={(e) => typed(e.target.value)}
          onBlur={() => {
            if (!input) return;
            if (checkTimer.current !== null) window.clearTimeout(checkTimer.current);
            setChecked(input);
            setFinal(true);
          }}
          placeholder={t("me.username.placeholder")}
          aria-invalid={issue !== null}
          aria-describedby="username-help"
          disabled={isSaving}
          // Under the map the keyboard must not jump the page down to it.
          autoFocus={!inCard}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${inCard ? "min-w-0 flex-1" : "w-44"} rounded-md border border-mk-line px-3 py-2 text-sm focus:border-mk-edge focus:outline-none disabled:opacity-50`}
        />
        <button
          type="submit"
          disabled={isSaving || !input.trim() || issue !== null}
          // In a card the button is as wide as the invite field's under it.
          className={`mk-btn mk-btn-sm mk-btn-ink shrink-0 px-3 whitespace-nowrap ${inCard ? "min-w-36" : ""}`}
        >
          {isSaving
            ? t("me.username.saving")
            : inCard
              ? t("me.naming.save")
              : t("me.username.save")}
        </button>
        {isEditing && (
          <button
            type="button"
            onClick={() => {
              setIsEditing(false);
              setInput("");
              setChecked("");
              setFinal(false);
              setError(null);
            }}
            disabled={isSaving}
            className="text-xs text-mk-sub underline hover:text-mk-sub"
          >
            {t("me.username.cancel")}
          </button>
        )}
      </div>
      <div
        id="username-help"
        aria-live="polite"
        className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] ${
          inCard ? "justify-start text-left" : "max-w-[20rem] justify-center text-center"
        }`}
      >
        {issueText ? (
          <>
            <span className="text-mk-warn-text">{issueText}</span>
            {suggestion && (
              <button
                type="button"
                onClick={() => typed(suggestion, true)}
                className="rounded-full border-[1.5px] border-mk-line bg-mk-surface px-2.5 py-0.5 font-semibold text-mk-text"
              >
                {t("me.username.try").replace("{name}", suggestion)}
              </button>
            )}
          </>
        ) : (
          <span className="text-mk-sub">{t("me.username.rule")}</span>
        )}
      </div>
      {error && !proof && takenBy !== null && (
        <MkMore
          variant="note"
          tone="danger"
          className="w-full max-w-sm"
          line={t("me.username.takenShort")}
          more={t("me.username.taken").replace("{wallet}", takenBy)}
        />
      )}
      {error && !proof && takenBy === null && (
        <p className="text-xs text-mk-danger">{error}</p>
      )}
      {proof && (
        <div className="flex w-full max-w-sm flex-col gap-2">
          <p className="text-center text-xs text-mk-sub">{error}</p>
          <ProvePhone
            replaced={proof.replaced}
            onProven={() => {
              setProof(null);
              setError(null);
            }}
          />
        </div>
      )}
    </form>
  );
}
