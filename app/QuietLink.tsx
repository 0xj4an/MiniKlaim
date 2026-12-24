"use client";

import Link from "next/link";
import { type ComponentProps, useEffect, useState } from "react";
import { readsHaveIdled, whenReadsIdle } from "@/lib/client/apiQueue";

/**
 * Prefetch order once the reads are done: the pages players open most go
 * first. Each prefetch is about two requests, so one page at a time keeps
 * them inside the same 3-at-once budget as the reads.
 */
const PREFETCH_ORDER = [
  "/run",
  "/me",
  "/community",
  "/league",
  "/stats",
  "/about",
];
const PREFETCH_STEP_MS = 400;

function prefetchDelay(href: string): number {
  const path = href.split(/[?#]/)[0];
  const i = PREFETCH_ORDER.indexOf(path);
  return (i < 0 ? PREFETCH_ORDER.length : i) * PREFETCH_STEP_MS;
}

/**
 * Whether a Link to `href` may prefetch yet (B108). Next prefetches every
 * link that enters the viewport, outside our read line: on Home open that
 * was the bottom nav, the footer and the cards, up to 8 requests at once
 * with the reads the first screen waits for. They now wait until the line
 * empties (or 6 s), then go one page at a time; a tap before that still
 * navigates, only without the head start.
 */
export function usePrefetchReady(href: string): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      // After the first open the head start is the router cache's job.
      if (readsHaveIdled() && openPrefetchDone) return setReady(true);
      timer = setTimeout(() => {
        if (live) setReady(true);
      }, prefetchDelay(href));
    };
    void whenReadsIdle().then(() => {
      if (live) go();
    });
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [href]);
  return ready;
}

let openPrefetchDone = false;
if (typeof window !== "undefined") {
  void whenReadsIdle().then(() => {
    setTimeout(
      () => {
        openPrefetchDone = true;
      },
      (PREFETCH_ORDER.length + 1) * PREFETCH_STEP_MS,
    );
  });
}

/** `next/link` whose prefetch waits for the read line (B108). */
export function QuietLink({ prefetch, ...rest }: ComponentProps<typeof Link>) {
  const ready = usePrefetchReady(String(rest.href));
  return (
    <Link
      prefetch={prefetch === false || !ready ? false : prefetch}
      {...rest}
    />
  );
}
