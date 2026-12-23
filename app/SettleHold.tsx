"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

/** The longest Home waits for its lower cards before it shows them anyway. */
export const SETTLE_HOLD_MAX_MS = 3000;

/**
 * Holds a group of late cards out of sight until they have all landed, and
 * shows one placeholder in their place meanwhile (B098 follow-up).
 *
 * A returning player's Home has cards whose presence nobody knows before
 * their data answers: a notice (streak, badges to claim), the league card or
 * no league at all. Each one landing on its own moved everything under it,
 * one jump per card. Here the cards render and fetch as usual, but laid out
 * invisibly at the top of the slot, while the placeholder holds the slot's
 * place. Once no skeleton is left among them (a pulsing `animate-pulse`
 * element), `ready` is true, or SETTLE_HOLD_MAX_MS has passed, they take the
 * slot in one paint. They start at the same point they were laid out at, so
 * they do not count as moving; only what is below the slot can move, and
 * the placeholder is tall enough to keep that out of the first screen.
 * What sits below the slot carries `settle-after` and stays hidden while
 * held, so it first shows where it will stay, even when the slot ends
 * shorter than the placeholder.
 *
 * A card that shows something final-looking while its data is still on the
 * way marks it `data-settling`, so the hold waits for it like a skeleton.
 *
 * The same elements stay mounted throughout (only classes change), so no
 * card refetches or loses its state on release.
 */
export function SettleHold({
  hold,
  ready,
  placeholder,
  children,
}: {
  /** False: the cards are shown as they come, as before. */
  hold: boolean;
  /** The parent's own data has answered (the cards' skeletons are read from the DOM). */
  ready: boolean;
  placeholder: ReactNode;
  children: ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);
  const [released, setReleased] = useState(false);
  const held = hold && !released;

  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => setReleased(true), SETTLE_HOLD_MAX_MS);
    return () => clearTimeout(timer);
  }, [held]);

  useEffect(() => {
    if (!held || !ready) return;
    const el = content.current;
    if (!el) return;
    const check = () => {
      if (!el.querySelector(".animate-pulse, [data-settling]")) setReleased(true);
    };
    check();
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, [held, ready]);

  return (
    <div
      className={held ? "relative w-full" : "contents"}
      // Read by CSS (.settle-after): what sits below the slot stays hidden
      // while held, so a slot that ends shorter than its placeholder (no
      // league this week) does not pull it up in view on release.
      data-settle-held={held || undefined}
    >
      {held && placeholder}
      <div
        ref={content}
        aria-hidden={held || undefined}
        className={
          held
            ? "invisible absolute inset-x-0 top-0 flex flex-col items-center gap-3"
            : "contents"
        }
      >
        {children}
      </div>
    </div>
  );
}
