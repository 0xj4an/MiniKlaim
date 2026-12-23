"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { type State, WagmiProvider } from "wagmi";
import { wagmiConfig } from "@/lib/wallet/config";
import { PostHogProvider } from "@/app/PostHogProvider";
import { SentryContext } from "@/app/SentryContext";
import { ThemeSync } from "@/app/ThemeSync";
import { type Locale, ServerLocaleProvider } from "@/lib/i18n";

export function Providers({
  children,
  initialState,
  locale = "en",
}: {
  children: React.ReactNode;
  initialState?: State;
  /** The locale the server rendered with, so hydration matches it. */
  locale?: Locale;
}) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <ServerLocaleProvider locale={locale}>
      <WagmiProvider config={wagmiConfig} initialState={initialState}>
        <QueryClientProvider client={queryClient}>
          <PostHogProvider />
          <SentryContext />
          <ThemeSync />
          {children}
        </QueryClientProvider>
      </WagmiProvider>
    </ServerLocaleProvider>
  );
}
