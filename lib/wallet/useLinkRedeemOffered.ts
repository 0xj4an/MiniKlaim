"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { isMiniPay } from "@/lib/minipay";

/**
 * Whether this page may offer redeeming a link code. Always outside MiniPay.
 * Inside it, only once the server says MiniPay accepts the redeem transaction
 * (MINIPAY_LINK_REDEEM, see lib/link/redeemFlag). False until known, so the
 * refused path never flashes on screen.
 *
 * "Known" includes knowing whether this is MiniPay at all. Reading that
 * through useInMiniPay gave false on the first render, so inside MiniPay the
 * offer showed for a frame and then went away: a 33 px jump on Home for
 * every new player (B098 follow-up). The check runs before paint instead.
 */
export function useLinkRedeemOffered(): boolean {
  const [inMiniPay, setInMiniPay] = useState<boolean | null>(null);
  const [allowedInMiniPay, setAllowedInMiniPay] = useState(false);
  useLayoutEffect(() => {
    setInMiniPay(isMiniPay());
  }, []);
  useEffect(() => {
    if (!inMiniPay) return;
    let cancelled = false;
    void fetch("/api/link")
      .then((r) => (r.ok ? (r.json() as Promise<{ redeemInMiniPay?: boolean }>) : null))
      .then((body) => {
        if (!cancelled) setAllowedInMiniPay(body?.redeemInMiniPay === true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [inMiniPay]);
  return inMiniPay === false || (inMiniPay === true && allowedInMiniPay);
}
