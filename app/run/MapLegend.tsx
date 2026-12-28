"use client";

import { MkMore } from "@/app/MkMore";
import { useEffect, useState } from "react";
import { CloseButton } from "@/app/CloseButton";
import { Icon } from "@/app/Icon";
import { track } from "@/lib/analytics";
import { useLocale } from "@/lib/i18n";
import { HEX_COLORS, LEVEL_DARK } from "@/lib/map/hexColors";
import { TOP_COLORS } from "@/lib/map/topColors";

const SEEN_KEY = "run_legend_seen";

/**
 * What the colors on the run map mean, and the four rules behind them.
 *
 * The map carried five visual states (yours, this run's, someone else's,
 * a darker shade per level, and the rim on blocks spent today) and nothing
 * on screen said what any of them were. A player found out a block was
 * spent by walking onto it.
 *
 * Lives behind the "?" button, which shows a dot until first opened.
 */
export function MapLegend({
  strength,
  aboveCompass,
}: {
  strength: boolean;
  /** The compass sits under it (MapLibre tiers); on the grid it does not. */
  aboveCompass: boolean;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);

  // Until the legend has been opened once, the "?" carries a dot. It used to
  // open by itself on a player's second visit, a full sheet of rules over
  // the map before they could start; now it waits to be asked.
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    try {
      setUnseen(!localStorage.getItem(SEEN_KEY));
    } catch {
      // Private mode: no dot, the button still works.
    }
  }, []);

  const close = () => {
    setOpen(false);
    setUnseen(false);
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // Nothing to remember it in; it will open again next visit.
    }
  };

  const swatch = (color: string, extra = "") => (
    <span
      aria-hidden
      className={`inline-block h-5 w-5 shrink-0 rounded-md border border-mk-line ${extra}`}
      style={{ backgroundColor: color }}
    />
  );

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          track("run_legend_opened", { auto: false });
        }}
        aria-label={t("run.legend.open")}
        className="mk-tile absolute right-3 z-10 flex h-11 w-11 items-center justify-center text-mk-text"
        // The right column before a run: center at 18.5 rem, compass one
        // button (2.75 rem) and a 0.5 rem gap above it, then this.
        style={{
          bottom: `calc(env(safe-area-inset-bottom) + ${aboveCompass ? 25 : 21.75}rem)`,
        }}
      >
        <Icon name="help" className="h-6 w-6" />
        {unseen && (
          <span
            aria-hidden
            className="absolute top-0 right-0 h-3 w-3 rounded-full border-2 border-mk-surface bg-mk-orange"
          />
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("run.legend.title")}
          className="absolute inset-0 z-40 flex items-end justify-center bg-black/40"
          onClick={close}
        >
          <div
            className="max-h-[85%] w-full max-w-md overflow-y-auto rounded-t-3xl bg-mk-surface px-4 pt-5 pb-6 shadow-xl"
            style={{
              paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2 className="mk-title text-2xl text-mk-text">
                {t("run.legend.title")}
              </h2>
              <CloseButton onClick={close} className="h-7 w-7 shrink-0" />
            </div>

            <ul className="mt-4 space-y-3 text-[13px] leading-snug text-mk-sub">
              <li className="flex items-center gap-3">
                {swatch(HEX_COLORS.run)}
                <span>{t("run.legend.run")}</span>
              </li>
              <li className="flex items-center gap-3">
                {swatch(HEX_COLORS.mine)}
                <span>{t("run.legend.mine")}</span>
              </li>
              {strength && (
                <li className="flex items-center gap-3">
                  {swatch(HEX_COLORS.reinforced)}
                  <span>{t("run.legend.reinforced")}</span>
                </li>
              )}
              <li className="flex items-center gap-3">
                {swatch(HEX_COLORS.others)}
                <span>{t("run.legend.others")}</span>
              </li>
              <li>
                <span className="flex flex-wrap gap-1" aria-hidden>
                  {TOP_COLORS.map((color, i) => (
                    <span
                      key={color}
                      className="flex h-6 w-6 items-center justify-center rounded-md text-[13px] font-bold text-white"
                      style={{ backgroundColor: `var(--mk-top-${i + 1})` }}
                    >
                      {i + 1}
                    </span>
                  ))}
                </span>
                <span className="mt-1.5 block">{t("run.legend.top")}</span>
              </li>
              {strength && (
                <>
                  <li className="flex items-center gap-3">
                    <span className="flex shrink-0 gap-0.5" aria-hidden>
                      {swatch(HEX_COLORS.mine, "!h-5 !w-2.5")}
                      {swatch(LEVEL_DARK.mine, "!h-5 !w-2.5")}
                    </span>
                    <span>{t("run.legend.level")}</span>
                  </li>
                  <li className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-mk-line text-[13px] font-bold text-mk-sub"
                    >
                      ×3
                    </span>
                    <MkMore
                      variant="inline"
                      className="min-w-0 flex-1"
                      line={t("run.legend.timesShort")}
                      more={t("run.legend.times")}
                    />
                  </li>
                  <li className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className="inline-block h-5 w-5 shrink-0 rounded-md border-2 border-mk-edge bg-mk-line"
                    />
                    <span>{t("run.legend.hit")}</span>
                  </li>
                  <li className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className="inline-block h-5 w-5 shrink-0 rounded-md border-2 border-dashed border-mk-edge bg-mk-well"
                    />
                    <span>{t("run.legend.used")}</span>
                  </li>
                </>
              )}
            </ul>

            <h3 className="mt-5 text-sm font-semibold text-mk-text">
              {t("run.legend.rules")}
            </h3>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[13px] leading-snug text-mk-sub">
              <li>{t("run.legend.rule.move")}</li>
              {strength && (
                <>
                  <li>{t("run.legend.rule.reinforce")}</li>
                  <li>{t("run.legend.rule.attack")}</li>
                  <li>{t("run.legend.rule.daily")}</li>
                </>
              )}
              <li>{t("run.legend.rule.gps")}</li>
            </ol>

            <button
              type="button"
              onClick={close}
              className="mk-btn mt-5 w-full"
            >
              {t("run.legend.ok")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
