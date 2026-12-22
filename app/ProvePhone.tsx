"use client";

import { useEffect } from "react";
import { HexAlert, HexCheck } from "@/app/Hex";
import { type TranslationKey, useLocale } from "@/lib/i18n";
import { useProvePhone } from "@/lib/wallet/useProvePhone";
import { useWallet } from "@/lib/wallet/useWallet";

/**
 * What a phone without a valid owner key sees instead of a dead end (B063c):
 * one line on why, and a button that proves the wallet with a 0-value tx.
 * `replaced`: the server said this phone's key was replaced on another phone.
 * `onProven` lets the caller retry what was refused (rename, link code).
 */
export function ProvePhone({
  replaced,
  onProven,
}: {
  replaced: boolean;
  onProven: () => void;
}) {
  const { t } = useLocale();
  const { address } = useWallet();
  const { prove, state, error } = useProvePhone(address);

  useEffect(() => {
    if (state === "proven") onProven();
    // Once per proof; onProven may be a new function every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const busy = state === "sending" || state === "confirming";
  const errorKey: Record<typeof error, TranslationKey> = {
    cancelled: "prove.err.cancelled",
    wallet: "prove.err.wallet",
    expired: "prove.err.expired",
    limit: "prove.err.limit",
    failed: "prove.err.failed",
  };

  if (state === "proven") {
    return (
      <p className="flex items-center justify-center gap-1.5 text-xs font-semibold text-mk-guard-text">
        <HexCheck className="h-4 w-4 shrink-0" />
        {t("prove.done")}
      </p>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2 rounded-2xl border border-mk-warn-edge bg-mk-warn px-4 py-3 text-left">
      <p className="flex items-start gap-2 text-xs text-mk-warn-text">
        <HexAlert className="mt-0.5 h-4 w-4 shrink-0 text-mk-warn-text" />
        <span>
          {replaced && (
            <span className="block font-semibold text-mk-text">
              {t("prove.replaced")}
            </span>
          )}
          {t("prove.body")}
        </span>
      </p>
      {state === "error" && (
        <p role="alert" className="text-xs text-mk-danger">
          {t(errorKey[error])}
        </p>
      )}
      <button
        type="button"
        onClick={() => void prove()}
        disabled={busy || !address}
        className="mk-btn mk-btn-sm w-full px-4 disabled:opacity-60"
      >
        {state === "sending"
          ? t("prove.sending")
          : state === "confirming"
            ? t("prove.confirming")
            : t("prove.cta")}
      </button>
    </div>
  );
}
