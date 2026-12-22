"use client";

import { useSyncExternalStore } from "react";
import { setThemeSuperProperty, track } from "@/lib/analytics";
import {
  THEME_COLOR,
  THEME_COOKIE,
  THEME_KEY,
  isThemePick,
  resolveTheme,
  type ResolvedTheme,
  type ThemePick,
} from "@/lib/themeShared";

export type { ResolvedTheme, ThemePick };

/**
 * The player's theme (Tu > Ajustes > Apariencia), shared like the locale in
 * lib/i18n: one value at module scope, every useTheme() subscribes to it.
 *
 * `pick` is what the player chose (auto follows the phone). `resolved` is
 * always light or dark and is what <html data-theme> holds; the inline head
 * script (themeHeadScript) sets it before paint, so this store only keeps it
 * in step afterwards, including a live phone change while on auto.
 */
type State = { pick: ThemePick; resolved: ResolvedTheme };

const SERVER_STATE: State = { pick: "auto", resolved: "light" };
let state: State = SERVER_STATE;
let hydrated = false;
const listeners = new Set<() => void>();

function phoneIsDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

function storedPick(): ThemePick {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    if (isThemePick(v)) return v;
  } catch {
    // Private mode: fall back to the cookie.
  }
  const m = document.cookie.match(/(?:^|;\s*)mk-theme=(auto|light|dark)/);
  return m ? (m[1] as ThemePick) : "auto";
}

/** Write the resolved theme to <html> and the browser bar color. */
function apply(next: State): void {
  const root = document.documentElement;
  root.setAttribute("data-theme", next.resolved);
  // In auto the two media-bound tags already match the phone. A forced pick
  // paints both with the picked theme's color.
  for (const meta of document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]',
  )) {
    const media = meta.getAttribute("media") ?? "";
    const forMedia = media.includes("dark") ? THEME_COLOR.dark : THEME_COLOR.light;
    meta.setAttribute(
      "content",
      next.pick === "auto" ? forMedia : THEME_COLOR[next.resolved],
    );
  }
}

function set(next: State): void {
  state = next;
  hydrated = true;
  apply(next);
  setThemeSuperProperty(next.resolved);
  for (const l of listeners) l();
}

function onPhoneChange(): void {
  if (state.pick !== "auto") return;
  const resolved = resolveTheme("auto", phoneIsDark());
  if (resolved !== state.resolved) set({ pick: "auto", resolved });
}

if (typeof window !== "undefined") {
  queueMicrotask(() => {
    if (hydrated) return;
    const pick = storedPick();
    set({ pick, resolved: resolveTheme(pick, phoneIsDark()) });
  });
  if (typeof window.matchMedia === "function") {
    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addEventListener?.("change", onPhoneChange);
  }
  // Next can add theme-color tags to <head> after the first paint (streamed
  // viewport metadata). Paint any tag that arrives late with the current
  // theme, so a forced pick never leaves one with the other theme's color.
  if (typeof MutationObserver === "function") {
    new MutationObserver((records) => {
      if (!hydrated) return;
      const added = records.some((r) =>
        [...r.addedNodes].some(
          (n) => n instanceof HTMLMetaElement && n.name === "theme-color",
        ),
      );
      if (added) apply(state);
    }).observe(document.head, { childList: true });
  }
}

function setPick(pick: ThemePick): void {
  const from = state.pick;
  if (from === pick && hydrated) return;
  try {
    window.localStorage.setItem(THEME_KEY, pick);
  } catch {
    // The cookie below still carries it.
  }
  document.cookie = `${THEME_COOKIE}=${pick}; path=/; max-age=31536000; samesite=lax`;
  set({ pick, resolved: resolveTheme(pick, phoneIsDark()) });
  track("theme_changed", { from, to: pick });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTheme(): State & { setPick: (pick: ThemePick) => void } {
  const s = useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER_STATE,
  );
  return { ...s, setPick };
}
