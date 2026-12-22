"use client";

import { useState } from "react";
import { Icon } from "@/app/Icon";
import { badgeSvg } from "@/lib/onchain/badgeArt";
import { badgeGroups, type EvaluatedBadge } from "@/lib/onchain/badgeCatalog";

const COPY = {
  en: { level: "Level", of: "of", next: "Next:", done: "All earned" },
  es: { level: "Nivel", of: "de", next: "Siguiente:", done: "Completo" },
} as const;

export function BadgeArt({
  id,
  unlocked,
  size = 28,
}: {
  id: number;
  unlocked: boolean;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
    >
      <span
        className={`block h-full w-full ${unlocked ? "" : "opacity-35"}`}
        dangerouslySetInnerHTML={{ __html: badgeSvg(id, size) }}
      />
      {!unlocked && (
        <span
          className="absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-mk-surface text-mk-sub"
          style={{ width: size * 0.45, height: size * 0.45 }}
        >
          <Icon name="lock" className="h-[70%] w-[70%]" />
        </span>
      )}
    </span>
  );
}

/**
 * Badges grouped by category, one row per group: the highest badge earned,
 * the level reached (badges earned in the group), and the next goal. Tap a
 * group to see every badge in it. Used on /me and on public profiles.
 */
export function BadgeGroups({
  badges,
  locale,
  challengeIds,
  challengeLabel,
}: {
  badges: EvaluatedBadge[];
  locale: "en" | "es";
  /** Badges this week's challenge asks for: their group gets a small tag. */
  challengeIds?: number[];
  challengeLabel?: string;
}) {
  const copy = COPY[locale];
  const byId = new Map(badges.map((b) => [b.onchainId, b]));
  const [open, setOpen] = useState<Set<string>>(new Set());

  const toggle = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex flex-col divide-y divide-mk-line">
      {badgeGroups().map((group) => {
        const items = group.ids
          .map((id) => byId.get(id))
          .filter((b): b is EvaluatedBadge => !!b);
        if (items.length === 0) return null;
        const earned = items.filter((b) => b.unlocked);
        const top = earned[earned.length - 1] ?? null;
        const nextGoal = items.find((b) => !b.unlocked) ?? null;
        const isOpen = open.has(group.en);
        const pct = Math.round((earned.length / items.length) * 100);
        const name = locale === "es" ? group.es : group.en;
        return (
          <div key={group.en} className="py-2 first:pt-0 last:pb-0">
            <button
              type="button"
              onClick={() => toggle(group.en)}
              aria-expanded={isOpen}
              className="flex w-full items-center gap-3 text-left"
            >
              <BadgeArt
                id={(top ?? items[0]).onchainId}
                unlocked={!!top}
                size={32}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 break-words text-[15px] leading-tight font-semibold text-mk-text">
                      {name}
                    </span>
                    {challengeLabel &&
                      items.some((b) =>
                        challengeIds?.includes(b.onchainId),
                      ) && (
                        <span className="shrink-0 rounded-full bg-mk-reto-tint px-1.5 py-px text-[12px] font-semibold text-mk-reto-text">
                          {challengeLabel}
                        </span>
                      )}
                  </span>
                  <span className="shrink-0 text-[13px] text-mk-sub tabular-nums">
                    {copy.level} {earned.length} {copy.of} {items.length}
                  </span>
                </span>
                <span className="my-0.5 h-1 w-full overflow-hidden rounded-full bg-mk-well">
                  <span
                    className="block h-full rounded-full bg-mk-orange"
                    style={{ width: `${pct}%` }}
                  />
                </span>
                <span className="truncate text-[13px] text-mk-sub">
                  {top ? (
                    <span className="font-semibold text-mk-text">
                      {top.name}
                    </span>
                  ) : null}
                  {top ? " · " : null}
                  {nextGoal
                    ? `${copy.next} ${nextGoal.description}`
                    : copy.done}
                </span>
              </span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
                className={`shrink-0 text-mk-sub transition-transform ${isOpen ? "rotate-180" : ""}`}
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {isOpen && (
              <div className="mt-2 flex flex-col gap-1 pl-2">
                {items.map((b) => (
                  <div
                    key={b.onchainId}
                    className={`flex items-center justify-between gap-3 ${b.unlocked ? "text-mk-text" : "text-mk-sub"}`}
                  >
                    <span className="flex items-center gap-2">
                      <BadgeArt id={b.onchainId} unlocked={b.unlocked} />
                      <span className={b.unlocked ? "font-semibold" : ""}>
                        {b.name}
                      </span>
                    </span>
                    <span className="text-right text-xs text-mk-sub">
                      {b.description}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Compact summary for a leaderboard row: one cell per category with the
 * highest badge earned (grey when none), the category name and how many of
 * its badges are earned. The full grouped view stays on the profile.
 */
export function CompactBadgeGroups({
  earnedIds,
  locale,
}: {
  earnedIds: number[];
  locale: "en" | "es";
}) {
  const earned = new Set(earnedIds);
  return (
    // Three per row; a short last row sits centered, whatever the group count
    // (Design 2026-12-22). px-0.5 on each tile gives the old gap-x-1, which a
    // wrapping row of w-1/3 tiles cannot take as a gap without overflowing.
    <div className="flex flex-wrap justify-center gap-y-2">
      {badgeGroups().map((group) => {
        const got = group.ids.filter((id) => earned.has(id));
        const top = got[got.length - 1];
        const name = locale === "es" ? group.es : group.en;
        return (
          <div
            key={group.en}
            className="flex w-1/3 flex-col items-center gap-0.5 px-0.5 text-center"
            title={name}
          >
            <BadgeArt id={top ?? group.ids[0]} unlocked={top !== undefined} />
            <span className="min-h-[2lh] w-full break-words text-[12px] leading-tight text-mk-sub">
              {name}
            </span>
            <span className="font-mono text-[12px] leading-none text-mk-sub">
              {got.length}/{group.ids.length}
            </span>
          </div>
        );
      })}
    </div>
  );
}
