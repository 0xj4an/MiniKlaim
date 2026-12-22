"use client";

import { useLocale } from "@/lib/i18n";
import { Icon } from "@/app/Icon";
import { type MoveMode, moveModeLabelKey } from "@/lib/runs/moveMode";

/** How the run was done (foot, bike, car, plane), as an icon with a label for screen readers. */
export function MoveModeIcon({
  mode,
  showLabel = false,
  className = "",
}: {
  mode: MoveMode | null;
  showLabel?: boolean;
  className?: string;
}) {
  const { t } = useLocale();
  if (!mode) return null;
  const label = t(moveModeLabelKey(mode));
  return (
    <span
      className={`inline-flex items-center gap-1 ${className}`}
      title={label}
      aria-label={label}
      role="img"
    >
      <Icon name={mode} className="h-4 w-4" />
      {showLabel && <span>{label}</span>}
    </span>
  );
}
