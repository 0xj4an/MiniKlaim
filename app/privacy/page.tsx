"use client";

import { HomeLink } from "@/app/HomeLink";
import { SupportLink } from "@/app/SupportLink";
import { useLocale } from "@/lib/i18n";

export default function PrivacyPage() {
  const { t } = useLocale();
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-5 px-4 py-6 pb-24">
      <header className="flex items-center justify-between">
        <HomeLink />
        <h1 className="mk-title text-2xl">{t("privacy.title")}</h1>
        <span className="w-16" />
      </header>

      <p className="text-xs text-mk-sub">{t("common.lastUpdated")} 2026-12-23.</p>

      <section className="flex flex-col gap-2 text-sm leading-relaxed text-mk-sub">
        <h2 className="text-lg font-semibold text-mk-text">
          {t("privacy.stored.h")}
        </h2>
        <p>{t("privacy.stored.intro")}</p>
        <ul className="ml-6 list-disc">
          <li>{t("privacy.stored.l1")}</li>
          <li>{t("privacy.stored.l2")}</li>
          <li>{t("privacy.stored.l3")}</li>
          <li>{t("privacy.stored.l4")}</li>
          <li>{t("privacy.stored.l5")}</li>
          <li>{t("privacy.stored.l6")}</li>
          <li>{t("privacy.stored.l7")}</li>
          <li>{t("privacy.stored.l8")}</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2 text-sm leading-relaxed text-mk-sub">
        <h2 className="text-lg font-semibold text-mk-text">
          {t("privacy.notStored.h")}
        </h2>
        <ul className="ml-6 list-disc">
          <li>{t("privacy.notStored.l1")}</li>
          <li>{t("privacy.notStored.l2")}</li>
          <li>{t("privacy.notStored.l3")}</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2 text-sm leading-relaxed text-mk-sub">
        <h2 className="text-lg font-semibold text-mk-text">
          {t("privacy.public.h")}
        </h2>
        <p>{t("privacy.public.body")}</p>
      </section>

      <section className="flex flex-col gap-2 text-sm leading-relaxed text-mk-sub">
        <h2 className="text-lg font-semibold text-mk-text">
          {t("privacy.deletion.h")}
        </h2>
        <p>
          {t("privacy.deletion.before")}{" "}
          <SupportLink label={t("support.link.inline")} className="text-mk-orange-text underline" />{" "}
          {t("privacy.deletion.after")}
        </p>
      </section>

      <section className="flex flex-col gap-2 text-sm leading-relaxed text-mk-sub">
        <h2 className="text-lg font-semibold text-mk-text">
          {t("privacy.support.h")}
        </h2>
        <p>{t("privacy.support.body")}</p>
      </section>

      <section className="flex flex-col gap-2 text-sm leading-relaxed text-mk-sub">
        <h2 className="text-lg font-semibold text-mk-text">
          {t("privacy.analytics.h")}
        </h2>
        <p>{t("privacy.analytics.body")}</p>
      </section>

      <section className="flex flex-col gap-2 text-sm leading-relaxed text-mk-sub">
        <h2 className="text-lg font-semibold text-mk-text">
          {t("privacy.cookies.h")}
        </h2>
        <p>{t("privacy.cookies.body")}</p>
      </section>
    </main>
  );
}
