"use client";

import { useTheme } from "@/lib/theme";

/**
 * Keeps the theme store alive on every page. lib/theme listens for a phone
 * change while on auto and repaints <html data-theme>; mounted here, from
 * Providers, that happens on all pages and not only on the ones that read
 * the theme themselves.
 */
export function ThemeSync() {
  useTheme();
  return null;
}
