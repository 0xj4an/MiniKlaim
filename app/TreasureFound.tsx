"use client";

import { Icon } from "@/app/Icon";
import { useLocale } from "@/lib/i18n";
import { formatPrize } from "@/lib/drops/format";
import { useClaimTreasures } from "@/lib/drops/useClaimTreasures";

export type FoundTreasure = {
  dropId: string;
  label: string | null;
  token: string;
  amount: string;
};

/**
 * Shown on the run screen the moment a batch wins a treasure. One tap claims:
 * the relayer submits it, the player signs nothing.
 */
export function TreasureFound({
  address,
  found,
  onClose,
}: {
  address: string | null;
  found: FoundTreasure[];
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const { claim, state } = useClaimTreasures(address, "run");
  if (found.length === 0) return null;
  const first = found[0];
  const prize = formatPrize(first.token, first.amount, locale);
  const body = first.label
    ? t("treasure.found.body").replace("{amount}", prize).replace("{place}", first.label)
    : t("treasure.found.bodyNoPlace").replace("{amount}", prize);

  return (
    <div
      role="status"
      className="absolute top-16 right-4 left-4 z-30 flex flex-col gap-2 rounded-md border border-mk-warn-edge bg-mk-warn p-4 text-center shadow-lg"
    >
      <p className="text-base font-bold text-mk-warn-text"><Icon name="gift" className="mr-1 inline h-5 w-5 align-[-4px]" />
        {t("treasure.found.h")}</p>
      <p className="text-sm text-mk-warn-text">{body}</p>
      {state === "sent" ? (
        <>
          <p className="text-sm font-medium text-mk-guard-text">{t("treasure.sent")}</p>
          <button onClick={onClose} className="mx-auto text-xs text-mk-sub underline">
            OK
          </button>
        </>
      ) : (
        <>
          <button
            onClick={() => void claim(found.length)}
            disabled={state === "claiming" || !address}
            className="mx-auto rounded-full bg-mk-sun px-8 py-2 text-sm font-semibold text-mk-text disabled:opacity-60"
          >
            {state === "claiming" ? t("treasure.claiming") : t("treasure.claim")}
          </button>
          <p className="text-xs text-mk-warn-text">{t("treasure.free")}</p>
          {state === "error" && <p className="text-xs text-mk-danger">{t("treasure.failed")}</p>}
          <button onClick={onClose} className="mx-auto text-xs text-mk-sub underline">
            {t("treasure.later")}
          </button>
        </>
      )}
    </div>
  );
}
