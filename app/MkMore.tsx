"use client";

import { useId, useState, type ReactNode } from "react";

/**
 * Short line, tap for more (BRAND.md; owner 2026-12-27: "usa mismas
 * tecnicas de desplegar textos explicativos asi como el avion ... en toda la
 * app"). One short line with a chevron; the whole row is the tap target and
 * opens the rest. Starts closed every time it mounts.
 *
 * - `pill`: map banners. 32 px, 13 px 600; open, the pill holds the full
 *   sentence in 13/18 400 instead of the short line (the plane notice).
 * - `inline`: inside a card or sheet. 44 px row, line in 14/20; the rest
 *   opens below in 13/18 sub.
 * - `note`: stats help. A 13 px sub line ("How it's counted"), rest below.
 *
 * Never put behind the tap: a price, what the player gets, an action they
 * must take, or legal text.
 */
export type MkMoreTone = "danger" | "warn" | "text" | "inherit";

const toneText: Record<MkMoreTone, string> = {
  danger: "text-mk-danger",
  warn: "text-mk-orange-text",
  text: "text-mk-text",
  // Inside a tinted box that already sets the color (warn notes).
  inherit: "",
};

export function MkMore({
  variant,
  line,
  more,
  tone = "text",
  className = "",
}: {
  variant: "pill" | "inline" | "note";
  line: ReactNode;
  more: ReactNode;
  tone?: MkMoreTone;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();

  if (variant === "pill") {
    return (
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex min-h-8 items-center gap-1.5 border-2 border-mk-edge bg-mk-surface px-3 shadow-md ${toneText[tone]} ${
          open
            ? "rounded-2xl py-1.5 text-left text-[13px] leading-[18px] font-normal text-pretty"
            : "rounded-full text-[13px] leading-4 font-semibold"
        } ${className}`}
      >
        <span>{open ? more : line}</span>
        <Chevron open={open} />
      </button>
    );
  }

  const row =
    variant === "inline"
      ? `min-h-11 text-[14px] leading-5 ${toneText[tone]}`
      : `min-h-8 text-[13px] leading-[18px] ${tone === "text" ? "text-mk-sub" : toneText[tone]}`;
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 text-left text-pretty ${row}`}
      >
        <span>{line}</span>
        <Chevron open={open} />
      </button>
      {open && (
        <div
          id={id}
          className={`pb-1.5 text-[13px] leading-[18px] font-normal text-pretty ${tone === "inherit" ? "" : "text-mk-sub"}`}
        >
          {more}
        </div>
      )}
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 12 12"
      aria-hidden="true"
      className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path
        d="M2.5 4.5 6 8l3.5-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
