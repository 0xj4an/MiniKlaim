"use client";

import Link from "next/link";
import { useLocale } from "@/lib/i18n";
import { SupportLink } from "@/app/SupportLink";
import { XLink } from "@/app/XLink";

export function LegalFooter() {
  const { t } = useLocale();
  return (
    <footer
      data-legal-footer="tabs"
      className="mt-8 flex flex-col gap-2 border-t border-mk-line pt-6 text-xs text-mk-sub"
    >
      <nav aria-label={t("home.legal.aria")} className="flex flex-wrap gap-x-4 gap-y-1">
        <Link
          href="/stats"
          className="inline-flex min-h-11 items-center underline hover:text-mk-sub"
        >
          {t("about.footer.stats")}
        </Link>
        <Link
          href="/privacy"
          className="inline-flex min-h-11 items-center underline hover:text-mk-sub"
        >
          {t("about.footer.privacy")}
        </Link>
        <Link
          href="/terms"
          className="inline-flex min-h-11 items-center underline hover:text-mk-sub"
        >
          {t("about.footer.terms")}
        </Link>
        <SupportLink
          label={t("support.link.help")}
          className="inline-flex min-h-11 items-center underline hover:text-mk-sub"
        />
        <XLink
          label={t("about.footer.x")}
          iconOnly
          className="min-h-11 min-w-11 justify-center text-mk-sub hover:text-mk-text"
        />
      </nav>
      <p>{t("about.footer.disclaimer")}</p>
    </footer>
  );
}
