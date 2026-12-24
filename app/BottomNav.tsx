"use client";

import { QuietLink } from "@/app/QuietLink";
import { usePathname, useRouter } from "next/navigation";
import { usePendingNav } from "@/app/PendingLink";
import { track } from "@/lib/analytics";
import { type TranslationKey, useLocale } from "@/lib/i18n";

type Tab = {
  href: string;
  key: TranslationKey;
  Icon: (props: { className?: string }) => React.JSX.Element;
};

const TABS: Tab[] = [
  { href: "/", key: "nav.home", Icon: HexIcon },
  { href: "/me", key: "nav.you", Icon: PersonIcon },
  { href: "/community", key: "nav.community", Icon: UsersIcon },
  { href: "/stats", key: "nav.stats", Icon: ChartIcon },
  { href: "/about", key: "nav.help", Icon: HelpIcon },
];

/**
 * Persistent bottom tab bar mounted in the root layout. Home is the first
 * tab: before it was added no tab lit up on the home screen and the only way
 * back to it was each page's own back button. Hidden on `/run`
 * where the fullscreen map already claims the bottom area for the
 * Start/Finish button. Each tab is a min 44x44 tap target, uses a
 * translated label, and highlights the current route. Renders `bottom-0`
 * with safe-area inset so it clears the iOS home indicator.
 *
 * Also hosts the language toggle on the far right (was previously a
 * floating top-right widget that collided with per-page headers, most
 * visibly on /me's refresh button).
 *
 * Pages that show the tab bar must reserve room via `pb-20` (or equivalent)
 * on their main container so content is not clipped by the bar.
 */
export function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();
  // The tapped tab lights up at once, before its screen has loaded (B097).
  const { pendingHref, start } = usePendingNav();

  if (pathname === "/run") return null;

  return (
    <nav
      className="border-mk-line bg-mk-surface fixed right-0 bottom-0 left-0 z-30 border-t-[1.5px]"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0)" }}
      aria-label="Primary"
      data-tab-order="home-you-community-stats-help"
    >
      <div className="mx-auto flex max-w-2xl items-stretch">
        {TABS.map((tab) => {
          const pending = pendingHref === tab.href;
          const isActive =
            pendingHref !== null
              ? pending
              : pathname === tab.href ||
                (tab.href !== "/" && pathname?.startsWith(`${tab.href}/`));
          const { Icon } = tab;
          return (
            <QuietLink
              key={tab.href}
              href={tab.href}
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey) start(tab.href);
              }}
              className={`active:bg-mk-well flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[12px] leading-tight font-semibold tracking-tight transition-colors max-[359px]:text-[11.5px] max-[359px]:font-medium ${
                isActive ? "text-mk-orange-text" : "text-mk-sub"
              } ${pending ? "mk-tab-pending" : ""}`}
              aria-current={isActive && !pending ? "page" : undefined}
              aria-busy={pending || undefined}
            >
              <Icon className="h-[22px] w-[22px]" />
              <span className="max-w-full truncate">{t(tab.key)}</span>
            </QuietLink>
          );
        })}
        <button
          type="button"
          onClick={() => {
            const next = locale === "en" ? "es" : "en";
            track("locale_toggled", { from: locale, to: next });
            setLocale(next);
            // Server Components (home tagline, /p/[username]) read the locale
            // from the cookie at render time. router.refresh() reruns them
            // with the new cookie so their translations flip too, without a
            // full page reload flash.
            router.refresh();
          }}
          aria-label={
            locale === "en" ? "Cambiar a espanol" : "Switch to English"
          }
          className="border-mk-line text-mk-sub flex w-11 shrink-0 flex-col items-center justify-center gap-0.5 border-l-[1.5px] py-2 text-[12px] leading-tight font-medium"
        >
          <GlobeIcon className="h-[22px] w-[22px]" />
          {/*
           * The language this tap WILL give you, not the one you are in.
           *
           * It used to show the current locale, which is the wrong way round
           * for a button and it stranded people. The control is 48px wide and
           * sits flush against the Help tab, so it gets tapped by accident;
           * the app turned Spanish, the label then read ES, and a player
           * looking for English saw no button offering it. Measured over five
           * days, more people switched into Spanish each day than switched
           * back out (7 Nov: 31 in, 23 out; 6 Nov: 39 in, 27 out) on a player
           * base whose browsers are almost entirely English: two people in
           * two days had a Spanish browser against 31 a day going to Spanish.
           * The gap is people who could not find the way back, and one of
           * them wrote to support asking how to return to English.
           *
           * Showing the destination is the ordinary convention and makes the
           * return trip self-evident: in English it offers ES, in Spanish it
           * offers EN.
           */}
          <span>{locale === "en" ? "ES" : "EN"}</span>
        </button>
      </div>
    </nav>
  );
}

// The game's own shape: a flat-top hex, the block on the map.
function HexIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M7.5 4h9l4.5 8-4.5 8h-9L3 12z" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

function PersonIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function UsersIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function HelpIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function ChartIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  );
}

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}
