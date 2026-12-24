"use client";

import Link from "next/link";
import { QuietLink } from "@/app/QuietLink";
import { usePathname } from "next/navigation";
import { type ComponentProps, useEffect, useState } from "react";

/**
 * Tracks a tap on a link until the route actually changes, so the tapped
 * control can show it at once (B097). On a slow phone the next screen's
 * code can take over a second to arrive, and 80 players in a day tapped
 * the home start button or a tab and saw nothing happen in that time.
 * `useLinkStatus` only reports a pending state for links that were not
 * prefetched, so it misses exactly the slow-chunk case; local state set on
 * the tap does not.
 *
 * Cleared when the path changes, and when the page comes back from the
 * back-forward cache, so a returning player never sees a stuck spinner.
 */
export function usePendingNav() {
  const pathname = usePathname();
  const [pending, setPending] = useState<{ href: string; from: string } | null>(
    null,
  );
  // Drop a pending tap as soon as the path moves, so coming back to the
  // page it started on does not bring it back (BottomNav stays mounted in
  // the layout, Reviewer on #702). Adjusted during render, not in an effect.
  const [seenPath, setSeenPath] = useState(pathname);
  if (pathname !== seenPath) {
    setSeenPath(pathname);
    if (pending) setPending(null);
  }
  useEffect(() => {
    const clear = (e: PageTransitionEvent) => {
      if (e.persisted) setPending(null);
    };
    window.addEventListener("pageshow", clear);
    return () => window.removeEventListener("pageshow", clear);
  }, []);
  // A pending tap only counts while we are still on the page it started on.
  const pendingHref =
    pending && pending.from === pathname ? pending.href : null;
  const start = (href: string) => {
    if (href === pathname) return;
    setPending({ href, from: pathname ?? "" });
  };
  return { pendingHref, start };
}

/** A Link whose child render gets `pending` from the moment it is tapped. */
export function PendingLink({
  href,
  children,
  onClick,
  ...rest
}: Omit<ComponentProps<typeof Link>, "href" | "children"> & {
  href: string;
  children: (pending: boolean) => React.ReactNode;
}) {
  const { pendingHref, start } = usePendingNav();
  const pending = pendingHref === href;
  return (
    <QuietLink
      href={href}
      aria-busy={pending || undefined}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented && !e.metaKey && !e.ctrlKey) start(href);
      }}
      {...rest}
    >
      {children(pending)}
    </QuietLink>
  );
}

/** Small ring spinner sized to the text around it. Still under reduced motion. */
export function Spinner({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`mk-spinner ${className}`} />;
}
