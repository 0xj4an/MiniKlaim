import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import localFont from "next/font/local";
import { cookieToInitialState } from "wagmi";
import "./globals.css";
import { wagmiConfig } from "@/lib/wallet/config";
import dynamic from "next/dynamic";
import { Providers } from "./providers";
import { QueueSweep } from "./QueueSweep";
import { RefCapture } from "./RefCapture";
import { LogoMark } from "./Logo";
import { serverLocale, serverT } from "@/lib/i18nServer";
import { MAINTENANCE } from "@/lib/maintenance";
import { THEME_COLOR, THEME_COOKIE, themeHeadScript } from "@/lib/themeShared";

// The game's type: Barlow, drawn from road signs and licence plates, for a
// game played on streets. Three files, latin only, served from the app
// itself so the build needs no outside host. Only the condensed display
// weight is preloaded: it sets the numbers and the buttons, the largest
// text on every screen. The body falls back to the system font until it
// arrives, with matched metrics so nothing jumps.
const barlow = localFont({
  src: [
    { path: "./fonts/barlow-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/barlow-600.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-barlow",
  display: "swap",
  preload: false,
  fallback: ["system-ui", "Roboto", "sans-serif"],
});
const barlowCondensed = localFont({
  src: [
    {
      path: "./fonts/barlow-condensed-800.woff2",
      weight: "800",
      style: "normal",
    },
  ],
  variable: "--font-barlow-condensed",
  display: "swap",
  preload: true,
  fallback: ["Roboto Condensed", "system-ui", "sans-serif"],
});
const FONTS = `${barlow.variable} ${barlowCondensed.variable}`;

// Non-critical client UI split into its own chunk so it doesn't sit on the
// home critical-path bundle. Each component is "use client" already so no
// SSR work happens for them. The language toggle used to be a separate
// floating widget; it now lives inside BottomNav (see there for rationale).
const FarcasterReady = dynamic(() =>
  import("./FarcasterReady").then((m) => m.FarcasterReady),
);
const BottomNav = dynamic(() =>
  import("./BottomNav").then((m) => m.BottomNav),
);

const baseMetadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.miniklaim.fun",
  ),
  title: "MiniKlaim",
  description:
    "Move through the city. Klaim the blocks. A territory-capture game on Celo.",
  openGraph: {
    title: "MiniKlaim",
    description:
      "Walk, bike, or drive. The blocks you cross are yours on Celo.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "MiniKlaim",
    description: "Walk, bike, or drive. Klaim the blocks.",
  },
  other: {
    "talentapp:project_verification":
      "1ab9d6be6ebab071c11210474ceed66044004a2994d648f70d8e5b8d37836ef6da1de20f5b85048496de08da8297d276d31ad97334f88b05f2a919c5e9898ab8",
  },
};

/**
 * The share text (link previews on X, WhatsApp, Telegram) in the reader's
 * language, from the cookie or Accept-Language. The page description stays
 * as it was.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverT();
  const share = t("meta.share");
  return {
    ...baseMetadata,
    openGraph: { ...baseMetadata.openGraph, description: share },
    twitter: { ...baseMetadata.twitter, description: share },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  // Brand orange in light, the dark background in dark. A forced pick in
  // Tu > Ajustes repaints both tags (lib/theme).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
  ],
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const initialState = cookieToInitialState(
    wagmiConfig,
    (await headers()).get("cookie"),
  );
  // A forced theme is known on the server, so the page arrives in it. In
  // auto the head script resolves the phone setting before paint, and the
  // tokens' prefers-color-scheme rules cover a page without script.
  const themePick = (await cookies()).get(THEME_COOKIE)?.value;
  const serverTheme =
    themePick === "light" || themePick === "dark" ? themePick : undefined;
  const head = (
    <head>
      <script dangerouslySetInnerHTML={{ __html: themeHeadScript }} />
    </head>
  );

  if (MAINTENANCE) {
    const { t } = await serverT();
    return (
      <html
        lang="en"
        className={`${FONTS} bg-mk-bg`}
        data-theme={serverTheme}
        suppressHydrationWarning
      >
        {head}
        <body className="bg-mk-bg text-mk-text">
          <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
            <LogoMark size={72} />
            <h1 className="mk-title text-[1.75rem] text-mk-text">
              {t("maintenance.title")}
            </h1>
            <p className="max-w-xs text-sm leading-relaxed text-mk-sub">
              {t("maintenance.body")}
            </p>
          </main>
        </body>
      </html>
    );
  }

  const locale = await serverLocale();
  return (
    <html
        lang={locale}
        className={`${FONTS} bg-mk-bg`}
        data-theme={serverTheme}
        suppressHydrationWarning
      >
        {head}
      <body className="bg-mk-bg text-mk-text">
        <Providers initialState={initialState} locale={locale}>
          <FarcasterReady />
          <QueueSweep />
          <RefCapture />
          {children}
          <BottomNav />
        </Providers>
      </body>
    </html>
  );
}
