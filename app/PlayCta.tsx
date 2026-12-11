"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { minipayBrowseUrl } from "@/lib/client/ref";
import { useInMiniPay } from "@/lib/wallet/useInMiniPay";

/**
 * The play button on the public /r and /p pages. Opened from a shared link in
 * WhatsApp or a browser, it opens this same page inside MiniPay, where the
 * game runs and the page's ?ref= is kept; inside MiniPay it is the plain link
 * home. Server markup is the plain link, so nothing differs on hydration.
 */
export function PlayCta({
  className,
  playLabel,
  minipayLabel,
}: {
  className: string;
  playLabel: string;
  minipayLabel: string;
}) {
  const inMiniPay = useInMiniPay();
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    queueMicrotask(() => setHere(window.location.href));
  }, []);

  if (inMiniPay || !here) {
    return (
      <Link href="/" className={className}>
        {playLabel}
      </Link>
    );
  }
  return (
    <a href={minipayBrowseUrl(here)} className={className}>
      {minipayLabel}
    </a>
  );
}
