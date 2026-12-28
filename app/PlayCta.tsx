"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { track } from "@/lib/analytics";
import { minipayBrowseUrl, withHandoff } from "@/lib/client/ref";
import { useInMiniPay } from "@/lib/wallet/useInMiniPay";

/**
 * The play button on the public /r and /p pages. Opened from a shared link in
 * WhatsApp or a browser, it opens this same page inside MiniPay, where the
 * game runs and the page's ?ref= is kept; inside MiniPay it is the plain link
 * home. Server markup is the plain link, so nothing differs on hydration.
 * The MiniPay link carries ?via=handoff, so the app can count how many of
 * those taps actually open in MiniPay.
 */
export function PlayCta({
  page,
  className,
  playLabel,
  minipayLabel,
  href = "/",
}: {
  /** Which public page it sits on, for the tap event. */
  page: "run" | "profile" | "crew";
  className: string;
  /** Where the button goes inside MiniPay. Home unless said. */
  href?: string;
  playLabel: string;
  minipayLabel: string;
}) {
  const inMiniPay = useInMiniPay();
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    queueMicrotask(() => setHere(window.location.href));
  }, []);

  const tapped = (target: "minipay" | "home") => {
    let ref = false;
    try {
      ref = new URL(window.location.href).searchParams.has("ref");
    } catch {
      // Keep false.
    }
    track("share_cta_tapped", { page, target, ref });
  };

  if (inMiniPay || !here) {
    return (
      <Link href={href} className={className} onClick={() => tapped("home")}>
        {playLabel}
      </Link>
    );
  }
  return (
    <a
      href={minipayBrowseUrl(withHandoff(here))}
      className={className}
      onClick={() => tapped("minipay")}
    >
      {minipayLabel}
    </a>
  );
}
