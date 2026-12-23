"use client";

import { useEffect, useState } from "react";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";
import { createLogger } from "@/lib/logger";
import { useActiveChainKey } from "@/lib/onchain/useActiveChain";
import { useLinkRedeem } from "@/lib/wallet/useLinkRedeem";
import { forgetOwnerKey, ownerKeyHeaders } from "@/lib/wallet/ownerKey";
import { ProvePhone } from "@/app/ProvePhone";
import { useLinkRedeemOffered } from "@/lib/wallet/useLinkRedeemOffered";

const log = createLogger("ui:linkWallet");

const LIST_ROW = "flex flex-col gap-3 px-4 py-3 text-sm";
const CARD = "mk-flat flex flex-col gap-3 px-4 py-3 text-sm";

/**
 * Link the connected wallet to an existing MiniKlaim player so identity (name,
 * profile) is shared across chains. Two paths: generate a code here to enter on
 * another wallet, or enter a code from another wallet and prove control by
 * broadcasting an ownership tx (MiniPay-safe, no `personal_sign`).
 */
export function LinkWallet({
  address,
  inList = false,
  open = true,
}: {
  address: `0x${string}` | null;
  /** Drawn as a row of the profile's "More" list, not as a card of its own. */
  inList?: boolean;
  /** False while the list it sits in is closed: not in front of anyone yet. */
  open?: boolean;
}) {
  const { t } = useLocale();
  const chainKey = useActiveChainKey();
  const { redeem, state, error } = useLinkRedeem(address);
  const [code, setCode] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [proofNeeded, setProofNeeded] = useState(false);
  const [replaced, setReplaced] = useState(false);
  // Redeeming a code sends a 0-value transaction that MiniPay refuses every
  // time (30 days to 13 Nov 2026: 482 tries, 0 linked; 150 tries by 88
  // people in the 48 h to 17 Nov, all permission_denied). Inside MiniPay
  // only the code is offered, to be entered from the other wallet, until
  // MINIPAY_LINK_REDEEM says MiniPay accepts it (lib/link/redeemFlag).
  const redeemOffered = useLinkRedeemOffered();

  useEffect(() => {
    if (state === "linked") {
      const timer = window.setTimeout(() => window.location.reload(), 1500);
      return () => window.clearTimeout(timer);
    }
  }, [state]);

  // Count that the panel was actually in front of someone. Without this, zero
  // codes generated is unreadable: it could mean nobody wants to link, or it
  // could mean nobody ever got here. On 31 Oct the zero was read as the first
  // and it was never evidence for either (P67, P88).
  const seen = address !== null && open;
  useEffect(() => {
    if (seen) track("link_prompt_shown", {});
  }, [seen]);

  if (!address) return null;

  const busy = state === "sending" || state === "confirming";

  async function generate() {
    try {
      const owner = address as string;
      let sentKey = false;
      const send = async () => {
        const keyHeaders = await ownerKeyHeaders(owner);
        sentKey = Object.keys(keyHeaders).length > 0;
        return fetch(`/api/link?chain=${chainKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...keyHeaders },
          body: JSON.stringify({ address: owner }),
        });
      };
      let res = await send();
      // The key on this phone may have been replaced from another one. With
      // no key sent there is nothing to drop, and asking twice changes nothing.
      if (res.status === 403 && sentKey) {
        // Read before the keyless retry: only the first answer can say the
        // key was replaced on another phone.
        const first = (await res
          .clone()
          .json()
          .catch(() => null)) as { replaced?: boolean } | null;
        setReplaced(first?.replaced === true);
        forgetOwnerKey(owner);
        res = await send();
      }
      if (res.status === 403) {
        setProofNeeded(true);
        track("link_code_refused", { chain: chainKey });
        return;
      }
      const d = (await res.json()) as { code?: string };
      if (res.ok && d.code) {
        setProofNeeded(false);
        setCode(d.code);
        track("link_code_generated", { chain: chainKey });
      }
    } catch (e) {
      log.warn("generate code failed", {
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return (
    <div className={inList ? LIST_ROW : CARD}>
      <div>
        <p className="text-mk-text font-semibold">{t("me.link.title")}</p>
        <p className="text-mk-sub text-xs">{t("me.link.desc")}</p>
      </div>

      <div className="flex flex-col gap-1">
        {code ? (
          <div className="bg-mk-surface rounded-md px-3 py-2 text-center">
            <span className="text-mk-orange-text font-mono text-lg font-bold tracking-widest">
              {code}
            </span>
            <p className="text-mk-sub mt-1 text-[12px]">
              {t("me.link.codeHint")}
            </p>
          </div>
        ) : proofNeeded ? (
          <div className="flex flex-col gap-2">
            <p className="text-mk-sub text-xs">{t("me.link.proofNeeded")}</p>
            <ProvePhone
              replaced={replaced}
              onProven={() => {
                setProofNeeded(false);
                void generate();
              }}
            />
          </div>
        ) : (
          <button
            onClick={generate}
            className="mk-btn mk-btn-sm mk-btn-ink px-4"
          >
            {t("me.link.generate")}
          </button>
        )}
      </div>

      {/* Hidden once this wallet made a code: it cannot be redeemed here,
          and with both on one card players pasted it right back. From 5 to
          8 Dec 2026, 27 redeems from 18 players were the code's own wallet
          (409 same-player) against one real link. */}
      {redeemOffered && !code && (
        <div className="flex flex-col gap-1">
          <label className="text-mk-sub text-xs">
            {t("me.link.enterLabel")}
          </label>
          <div className="flex gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t("me.link.placeholder")}
              className="border-mk-line min-w-0 flex-1 rounded-md border px-3 py-2 font-mono text-sm uppercase"
            />
            <button
              onClick={() => void redeem(input)}
              disabled={busy || !input.trim()}
              className="mk-btn mk-btn-sm px-4 disabled:opacity-60"
            >
              {state === "sending"
                ? t("me.link.sending")
                : state === "confirming"
                  ? t("me.link.confirming")
                  : t("me.link.cta")}
            </button>
          </div>
          {state === "linked" && (
            <p className="text-mk-guard-text text-xs">{t("me.link.linked")}</p>
          )}
          {state === "error" && (
            <p className="text-mk-danger text-xs">
              {t(
                error === "busy"
                  ? "me.link.errorBusy"
                  : error === "same"
                    ? "me.link.errorSame"
                    : error === "cancelled"
                      ? "me.link.errorCancelled"
                      : error === "wallet"
                        ? "me.link.errorWallet"
                        : "me.link.error",
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
