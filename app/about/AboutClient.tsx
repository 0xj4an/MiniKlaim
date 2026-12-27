"use client";

import { HomeLink } from "@/app/HomeLink";
import { LegalFooter } from "@/app/LegalFooter";
import { SupportLink } from "@/app/SupportLink";
import { groupNumber } from "@/lib/formatNumber";
import { HOW_TO_STEPS, helpSections, helpValues, type HelpLimits } from "@/lib/help/sections";
import { useLocale } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18nDict";

type Props = {
  hexesV4: boolean;
  limits: HelpLimits;
};

export function AboutClient({ hexesV4, limits }: Props) {
  const { t, locale } = useLocale();
  const values = helpValues(limits);
  /** The text with its {limits} filled in, grouped as this language writes them. */
  const fill = (key: TranslationKey) =>
    t(key).replace(/\{(\w+)\}/g, (slot, name: string) =>
      name in values ? groupNumber(values[name], locale) : slot,
    );

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-4 py-6 pb-24">
      <header className="flex items-center justify-between">
        <HomeLink />
        <h1 className="mk-title text-2xl">{t("about.title")}</h1>
        <span className="w-16" />
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="mk-title text-xl">{t("about.howTo.header")}</h2>
        <ol className="ml-6 flex list-decimal flex-col gap-1.5 text-[15px] leading-snug text-mk-text">
          {HOW_TO_STEPS.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ol>
      </section>

      {helpSections(hexesV4).map((section) => (
        <section key={section.title} className="flex flex-col gap-3">
          <h2 className="mk-title text-xl">{t(section.title)}</h2>
          <div className="mk-flat flex flex-col divide-y divide-mk-line">
            {section.items.map((item) => (
              <details key={item.q} className="group">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-[15px] font-medium leading-snug text-mk-text [&::-webkit-details-marker]:hidden">
                  {fill(item.q)}
                  <svg
                    aria-hidden
                    viewBox="0 0 24 24"
                    className="h-4 w-4 shrink-0 text-mk-sub transition-transform group-open:rotate-180"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  >
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </summary>
                <p className="px-4 pb-3 text-sm leading-relaxed text-mk-sub">
                  {fill(item.a)}
                </p>
              </details>
            ))}
          </div>
        </section>
      ))}

      <section className="flex flex-col gap-3">
        <h2 className="mk-title text-xl">{t("about.contact.header")}</h2>
        <p className="text-sm leading-relaxed text-mk-sub">
          {t("about.contact.body")}{" "}
          <SupportLink className="text-mk-orange-text underline" openFromUrl />
          .
        </p>
        <p className="text-sm leading-relaxed text-mk-sub">
          {t("about.sla.body")}
        </p>
      </section>

      <LegalFooter />
    </main>
  );
}
