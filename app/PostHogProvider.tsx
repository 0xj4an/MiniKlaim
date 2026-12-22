"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useAccount, useChainId } from "wagmi";
import {
  identify,
  identityAction,
  initAnalytics,
  resetIdentity,
  syncClientContext,
  syncSessionRecording,
} from "@/lib/analytics";
import { enterScreen } from "@/lib/client/uiTelemetry";
import { isMiniPay } from "@/lib/minipay";

/**
 * Mounts the analytics client and keeps identity, replay and the per-screen
 * measures in sync with the router and wallet state. Placed inside
 * <Providers> so wagmi hooks are available. Renders nothing.
 *
 * Pageviews are not sent from here: posthog-js captures them on its own
 * (`capture_pageview` in lib/analytics).
 */
export function PostHogProvider() {
  useEffect(() => {
    initAnalytics();
    syncClientContext();
  }, []);

  const { address, status } = useAccount();
  const chainId = useChainId();
  const identified = useRef<string | null>(null);
  useEffect(() => {
    const action = identityAction(status, address, identified.current);
    if (action === "identify" && address) {
      identify(address, { env: detectEnv(), chain_id: chainId });
      identified.current = address.toLowerCase();
    } else if (action === "reset") {
      resetIdentity();
      identified.current = null;
    }
  }, [address, status, chainId]);

  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    syncClientContext();
    syncSessionRecording(pathname);
    enterScreen(pathname);
  }, [pathname]);

  return null;
}

function detectEnv():
  | "minipay"
  | "farcaster"
  | "metamask"
  | "browser"
  | "other" {
  if (typeof window === "undefined") return "other";
  if (isMiniPay()) return "minipay";
  const w = window as unknown as {
    ethereum?: { isMetaMask?: boolean };
    farcaster?: unknown;
  };
  if (w.farcaster) return "farcaster";
  if (w.ethereum?.isMetaMask) return "metamask";
  return "browser";
}
