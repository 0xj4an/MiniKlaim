"use client";

import { Icon } from "@/app/Icon";
import { CloseButton } from "@/app/CloseButton";
import { HexCheck, HexRing } from "@/app/Hex";
import { useEffect, useRef, useState } from "react";
import { BadgeArt } from "@/app/BadgeGroups";

/**
 * Game-style pieces of the weekly challenge: the sheet it opens in, the gift
 * that reveals last week's result, the coin jar, the hex missions, the
 * hold-to-enter button and the ticket. Presentation only; the card decides
 * what is true. CSS and pointer events only (no animation library), and every
 * animation is off under prefers-reduced-motion (app/globals.css).
 */

const REVEAL_KEY = (id: string) => `miniklaim.challengeReveal.${id}`;

function readSeen(id: string): boolean {
  try {
    return localStorage.getItem(REVEAL_KEY(id)) === "1";
  } catch {
    return false;
  }
}

/** Whether this player already opened the gift for challenge `id`. */
export function useRevealed(id: string | null): [boolean, () => void] {
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    // localStorage is read after mount so the server render matches.
    if (id) setSeen(readSeen(id));
  }, [id]);
  const open = () => {
    if (!id) return;
    try {
      localStorage.setItem(REVEAL_KEY(id), "1");
    } catch {
      // private mode: the gift just shows again next time
    }
    setSeen(true);
  };
  return [seen, open];
}

/**
 * Sheet that slides up from the bottom. The header row (drag bar, close) sits
 * outside the scroller, so content never scrolls under it. Its top edge stays
 * below the labels of the orange band on Home and below the notch.
 */
export function Sheet({
  open,
  onClose,
  closeLabel,
  labelledBy,
  topGap,
  close = "icon",
  children,
}: {
  open: boolean;
  onClose: () => void;
  closeLabel: string;
  /** Id of the element that names the dialog. */
  labelledBy?: string;
  /**
   * The header close: "icon" (default), "round" (the 32 px grey round X of
   * CloseButton), or "none" when the sheet's own link is the only way out
   * (the backdrop and Escape still close it).
   */
  close?: SheetClose;
  /**
   * Let the sheet rise to this many px from the top of the screen instead
   * of stopping under the home band (a sheet whose action must fit).
   */
  topGap?: number;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <SheetPanel
      onClose={onClose}
      closeLabel={closeLabel}
      labelledBy={labelledBy}
      topGap={topGap}
      close={close}
    >
      {children}
    </SheetPanel>
  );
}

export type SheetClose = "icon" | "round" | "none";

/** Bottom edge of the Home band in px, or null when it is not on screen. */
function bandBottom(): number | null {
  const el = document.querySelector("header.mk-band");
  if (!el) return null;
  const bottom = el.getBoundingClientRect().bottom;
  return bottom > 0 ? bottom : null;
}

/**
 * The sheet's max height as CSS: 8 px under the band and under the notch,
 * never shorter than 60dvh. Without the band (opened elsewhere): 85dvh.
 */
export function sheetMaxHeight(band: number | null): string {
  const notch = "calc(100dvh - env(safe-area-inset-top) - 8px)";
  if (band === null) return `min(85dvh, ${notch})`;
  return `max(60dvh, min(calc(100dvh - ${Math.round(band)}px - 8px), ${notch}))`;
}

/** Mounted on each open: fresh scroll state, fresh band measure, focus in. */
function SheetPanel({
  onClose,
  closeLabel,
  labelledBy,
  topGap,
  close,
  children,
}: {
  onClose: () => void;
  closeLabel: string;
  labelledBy?: string;
  topGap?: number;
  close: SheetClose;
  children: React.ReactNode;
}) {
  const [maxHeight] = useState(() =>
    topGap === undefined
      ? sheetMaxHeight(bandBottom())
      : `calc(100dvh - env(safe-area-inset-top) - ${topGap}px)`,
  );
  const [scrolled, setScrolled] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // Without a header close, focus the dialog itself.
    (closeRef.current ?? dialogRef.current)?.focus();
    return () => prev?.focus();
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label={closeLabel}
        tabIndex={-1}
        onClick={onClose}
        className="sheet-fade absolute inset-0 bg-black/40"
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        style={{ maxHeight }}
        className={`sheet-up relative mx-auto flex w-full max-w-md flex-col rounded-t-3xl bg-mk-surface shadow-2xl ${
          topGap === undefined ? "max-h-[85vh]" : ""
        }`}
      >
        <div
          className={`grid h-12 shrink-0 grid-cols-[44px_1fr_44px] items-center rounded-t-3xl bg-mk-surface px-1 ${
            scrolled ? "border-b border-mk-line" : ""
          }`}
        >
          <span />
          <span className="h-1.5 w-11 justify-self-center rounded-full bg-mk-line" />
          {close === "icon" ? (
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={closeLabel}
              className="flex h-11 w-11 items-center justify-center rounded-full text-mk-sub"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                aria-hidden
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          ) : close === "round" ? (
            <span className="flex h-11 w-11 items-center justify-center">
              <CloseButton ref={closeRef} onClick={onClose} label={closeLabel} />
            </span>
          ) : (
            <span />
          )}
        </div>
        <div
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-[max(2rem,env(safe-area-inset-bottom))]"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** The sealed gift. Tapping it reveals the result. */
export function Chest({
  label,
  onOpen,
}: {
  label: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className="flex flex-col items-center gap-1 rounded-xl px-6 py-2"
    >
      <Icon name="gift" className="chest-wobble h-20 w-20 text-mk-reto-text" />
      <span className="text-sm font-semibold text-mk-reto-text">{label}</span>
    </button>
  );
}

const CONFETTI = [
  "var(--mk-orange)",
  "var(--mk-sun)",
  "var(--mk-reto)",
  "var(--mk-guard)",
  "var(--mk-rival)",
];

/** A short burst of confetti over the parent (which must be `relative`). */
export function Confetti() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {Array.from({ length: 18 }, (_, i) => (
        <i
          key={i}
          className="confetti-bit"
          style={{
            left: `${(i * 37 + 5) % 96}%`,
            background: CONFETTI[i % CONFETTI.length],
            animationDelay: `${(i % 6) * 0.1}s`,
          }}
        />
      ))}
    </div>
  );
}

/** Short "6 d 21 h" for the compact card. */
export function shortLeft(msLeft: number): string | null {
  if (msLeft <= 0) return null;
  const totalMin = Math.floor(msLeft / 60_000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  return d > 0 ? `${d} d ${h} h` : h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export type HexMissionData = {
  id: number;
  name: string;
  /** What a badge needs, shown under its name. Run missions describe themselves. */
  desc?: string;
  status: "held" | "claim" | "missing";
  /** A mission of the week has no badge art: it shows the challenge mark. */
  icon?: "run";
  /** 0..1 */
  fraction: number;
  short: string;
  /**
   * The server could not say where the player stands (B101): no bar, a dash
   * for the count. Never a 0 that reads as "nothing done".
   */
  unknown?: boolean;
};

/**
 * The challenge badges as rows, drawn like the badge groups on the profile
 * (art, name, bar), because a mission is a badge. Names wrap, never cut: the
 * rule the player must meet is always readable.
 */
export function MissionRows({
  items,
  claimLabel,
  badgeLabel,
  onClaim,
}: {
  items: HexMissionData[];
  claimLabel: string;
  /** Opens the badge claim flow in place; without it the chip links to /me. */
  onClaim?: (badgeId: number) => void;
  /** Small chip before a badge mission's name. */
  badgeLabel?: string;
}) {
  return (
    <ul className="border-t border-mk-line">
      {items.map((m) => {
        const pct = Math.round(
          (m.status === "missing" ? Math.max(0, Math.min(1, m.fraction)) : 1) *
            100,
        );
        return (
          <li
            key={m.id}
            className="flex items-start gap-3 border-b border-mk-line py-3"
          >
            {m.status === "held" ? (
              <HexCheck className="mt-0.5 h-6 w-[22px] shrink-0 text-mk-reto-text" />
            ) : m.icon === "run" ? (
              <HexRing className="mt-0.5 h-6 w-[22px] shrink-0 text-mk-sub" />
            ) : (
              <span className="mt-0.5 shrink-0">
                <BadgeArt id={m.id} unlocked={m.status !== "missing"} size={24} />
              </span>
            )}
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="flex items-start justify-between gap-2">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] leading-snug font-medium text-mk-text">
                    {m.icon !== "run" && badgeLabel && (
                      <span className="mr-1.5 inline-block rounded-full bg-mk-well px-2 py-0.5 align-[1px] text-[12px] leading-none font-semibold text-mk-sub">
                        {badgeLabel}
                      </span>
                    )}
                    {m.name}
                  </span>
                  {m.desc && m.icon !== "run" && (
                    <span className="text-[13px] leading-snug text-mk-sub">
                      {m.desc}
                    </span>
                  )}
                </span>
                {m.status === "claim" && onClaim ? (
                  <button
                    type="button"
                    onClick={() => onClaim(m.id)}
                    className="shrink-0 self-start rounded-full bg-violet-100 px-2.5 py-1 text-[13px] font-semibold text-reto"
                  >
                    {claimLabel}
                  </button>
                ) : m.status === "claim" ? (
                  <a
                    href="/me"
                    className="mk-btn mk-btn-sm mk-btn-reto shrink-0 self-start px-3 text-base"
                  >
                    {claimLabel}
                  </a>
                ) : (
                  <span
                    className={`min-w-[2.5rem] shrink-0 self-start pt-0.5 text-right text-[13px] tabular-nums ${m.status === "held" ? "font-semibold text-mk-guard-text" : "text-mk-sub"}`}
                  >
                    {m.short}
                  </span>
                )}
              </span>
              {m.status !== "held" && !m.unknown && (
                <span className="block h-1.5 overflow-hidden rounded-full bg-mk-well">
                  <span
                    className={`block h-full rounded-full ${
                      m.status === "claim" ? "bg-mk-sun" : "bg-mk-reto"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
