"use client";

import { HexCheck, HexRing } from "@/app/Hex";
import { track } from "@/lib/analytics";
import { shareTo } from "@/lib/client/share";
import type { ClaimTreasuresState } from "@/lib/drops/useClaimTreasures";
import type { ReactNode } from "react";
import { useLocale } from "@/lib/i18n";

/** Where a winner's prize stands: not paid out yet, ready, sent, or in the wallet. */
export type PrizeStatus = "unpaid" | "claimable" | "pending" | "claimed";

/**
 * A winner's prize inside the challenge sheet: the claim while it waits, then
 * where it stands. It is the same claim the profile runs, so the prize can be
 * taken from either place.
 */
export function PrizeClaim({
  challengeId,
  status,
  amount,
  prize,
  onClaimed,
  after,
}: {
  challengeId: string;
  /** Null or absent: the server did not say. Shown as not ready yet. */
  status: PrizeStatus | null | undefined;
  /** The prize, already formatted. */
  amount: string;
  prize: {
    claim: (count: number) => Promise<boolean>;
    state: ClaimTreasuresState;
  };
  onClaimed: () => void;
  /** Shown under the share once the prize is claimed (the crew ask). */
  after?: ReactNode;
}) {
  const { t } = useLocale();
  if (status === "claimed" || prize.state === "sent") {
    return (
      <>
        <p className="text-sm font-medium [text-wrap:balance]">
          <HexCheck className="mr-1.5 inline-block h-[18px] w-5 align-middle text-mk-guard-text" />
          {t(
            status === "claimed"
              ? "challenge.prev.claimed"
              : "challenge.prev.sent",
          )}
        </p>
        <button
          type="button"
          onClick={() => {
            track("challenge_win_shared", { challenge: challengeId });
            void shareTo(
              "x",
              t("challenge.share.won").replace("{amount}", amount),
              "https://miniklaim.fun",
            );
          }}
          className="mk-btn mk-btn-sm mk-btn-ghost px-5"
        >
          {t("challenge.share")}
        </button>
        {after}
      </>
    );
  }
  if (status === "pending") {
    return (
      <p className="text-sm font-medium [text-wrap:balance]">
        <HexRing className="mr-1.5 inline-block h-[18px] w-5 align-middle text-mk-sub" />
        {t("challenge.prev.sent")}
      </p>
    );
  }
  if (status === "claimable") {
    return (
      <>
        <button
          onClick={() => void prize.claim(1).then((ok) => ok && onClaimed())}
          disabled={prize.state === "claiming"}
          className="mk-btn mk-btn-sm px-8 disabled:opacity-60"
        >
          {prize.state === "claiming"
            ? t("challenge.prev.claiming")
            : t("challenge.prev.claim").replace("{amount}", amount)}
        </button>
        {prize.state === "error" && (
          <p className="text-xs text-mk-danger">{t("challenge.prev.failed")}</p>
        )}
      </>
    );
  }
  return <p className="text-sm">{t("challenge.prev.unpaid")}</p>;
}
