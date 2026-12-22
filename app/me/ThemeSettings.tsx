"use client";

import { useLocale } from "@/lib/i18n";
import { useTheme, type ThemePick } from "@/lib/theme";

const PICKS: ThemePick[] = ["auto", "light", "dark"];

/**
 * Tu > Ajustes: the appearance pick. Automatic follows the phone; Light and
 * Dark override it and stick across reloads (lib/theme). The language stays
 * in the nav.
 */
export function ThemeSettings() {
  const { t } = useLocale();
  const { pick, setPick } = useTheme();
  const label: Record<ThemePick, string> = {
    auto: t("me.settings.theme.auto"),
    light: t("me.settings.theme.light"),
    dark: t("me.settings.theme.dark"),
  };
  return (
    <section className="mk-flat flex flex-col p-4">
      <h2 className="mk-title text-xl text-mk-text">{t("me.settings.title")}</h2>
      <p id="theme-label" className="mt-3 text-base font-semibold text-mk-text">
        {t("me.settings.theme")}
      </p>
      <div
        role="radiogroup"
        aria-labelledby="theme-label"
        className="mt-2 grid h-11 grid-cols-3 gap-1 rounded-[14px] border-2 border-mk-line bg-mk-bg p-0.5"
      >
        {PICKS.map((p) => {
          const on = pick === p;
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPick(p)}
              className={
                on
                  ? "theme-seg-on rounded-[11px] bg-mk-orange text-sm font-semibold text-white"
                  : "rounded-[11px] text-sm font-semibold text-mk-sub"
              }
            >
              {label[p]}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[13px] text-mk-sub">{t("me.settings.theme.hint")}</p>
    </section>
  );
}
