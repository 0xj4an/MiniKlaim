"use client";

import Link from "next/link";
import { Icon } from "@/app/Icon";
import { useLocale } from "@/lib/i18n";

/** The back-to-home tile at the top left of every secondary page. */
export function HomeLink() {
  const { t } = useLocale();
  return (
    <Link
      href="/"
      className="mk-tile inline-flex items-center gap-1 px-3 py-1.5 text-sm font-semibold text-mk-text"
    >
      <Icon name="back" className="h-4 w-4" />
      {t("common.home")}
    </Link>
  );
}
