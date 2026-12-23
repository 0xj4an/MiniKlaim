"use client";

import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useSyncExternalStore,
} from "react";
import { dictionaries, type Locale, type TranslationKey } from "./i18nDict";

export type { Locale, TranslationKey };
export { dictionaries };

const LOCALE_KEY = "miniklaim.locale";
const LOCALE_COOKIE = "miniklaim.locale";

// Single shared locale state at module scope. Every useLocale() consumer reads
// from and subscribes to the same value, so a call to setLocale() in any
// component fans out to every mounted component. The previous implementation
// held locale in a per-hook useState, which meant the BottomNav toggle only
// updated BottomNav itself and left the other 20 screens stuck.
let currentLocale: Locale = "en";
let hydrated = false;
const listeners = new Set<() => void>();

function detectInitialLocale(): Locale {
  if (typeof window === "undefined") return "en";
  try {
    const stored = window.localStorage.getItem(LOCALE_KEY);
    if (stored === "en" || stored === "es") return stored;
  } catch {
    // ignore
  }
  const match = document.cookie.match(/(?:^|;\s*)miniklaim\.locale=(en|es)/);
  if (match) return match[1] as Locale;
  const browser = navigator.language?.toLowerCase() ?? "";
  return browser.startsWith("es") ? "es" : "en";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): Locale {
  return currentLocale;
}

// The locale the server rendered with (cookie, then Accept-Language; see
// lib/i18nServer). SSR and hydration read it, so a Spanish reader's first
// paint is already Spanish. It used to be a fixed "en": every screen opened
// in English and switched a moment later (B098, Design).
const ServerLocaleContext = createContext<Locale>("en");

export function ServerLocaleProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}) {
  return createElement(
    ServerLocaleContext.Provider,
    { value: locale },
    children,
  );
}

function emit(): void {
  for (const l of listeners) l();
}

function setLocaleShared(next: Locale): void {
  if (currentLocale === next && hydrated) return;
  currentLocale = next;
  hydrated = true;
  try {
    window.localStorage.setItem(LOCALE_KEY, next);
  } catch {
    // ignore quota
  }
  document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  emit();
}

if (typeof window !== "undefined") {
  // One-time pick from storage/cookie/browser preference. Hydration reads
  // the server's locale (ServerLocaleProvider); when this pick differs, the
  // emit() moves subscribers to it right after.
  queueMicrotask(() => {
    if (hydrated) return;
    currentLocale = detectInitialLocale();
    hydrated = true;
    emit();
  });
}

export function useLocale(): {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey) => string;
} {
  const serverLocale = useContext(ServerLocaleContext);
  const locale = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => serverLocale,
  );
  return {
    locale,
    setLocale: setLocaleShared,
    t: (key: TranslationKey) => dictionaries[locale][key],
  };
}
