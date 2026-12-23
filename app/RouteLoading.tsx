"use client";

import { Spinner } from "@/app/PendingLink";
import { useLocale } from "@/lib/i18n";

/**
 * Route-level fallback while a screen's code arrives (B097). The bottom nav
 * lives in the root layout and stays; this fills the page area only. /run
 * has no nav and a full-screen map, so it gets the whole screen and says it
 * is opening the map.
 */
export function RouteLoading({ fullscreen = false }: { fullscreen?: boolean }) {
  const { t } = useLocale();
  return (
    <div
      role="status"
      aria-live="polite"
      className={`bg-mk-bg text-mk-sub flex w-full flex-col items-center justify-center gap-3 ${
        fullscreen ? "fixed inset-0 z-40" : "min-h-dvh pb-20"
      }`}
    >
      <Spinner className="text-mk-orange-text text-[28px]" />
      <span className="text-sm font-semibold">
        {fullscreen ? t("home.cta.opening") : t("common.loading")}
      </span>
    </div>
  );
}
