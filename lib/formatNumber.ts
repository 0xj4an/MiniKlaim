/**
 * A count with its thousands grouped, in the player's language.
 *
 * Spanish does not group four-digit numbers by default ("4001" beside
 * "27.044"), which on a screen of counts reads as two formats. Grouping
 * always keeps every count in the app looking the same.
 */
export function groupNumber(n: number, locale: string, maxFractionDigits = 0): string {
  try {
    return new Intl.NumberFormat(locale, {
      // "always" is newer than this project's TypeScript lib knows. An older
      // WebView treats it as true, which is the default behaviour.
      useGrouping: "always" as unknown as boolean,
      maximumFractionDigits: maxFractionDigits,
    }).format(n);
  } catch {
    return n.toLocaleString(locale, { maximumFractionDigits: maxFractionDigits });
  }
}

/**
 * A number with exactly `digits` decimals, in the player's language
 * ("12.5" in English, "12,5" in Spanish).
 */
export function fixedNumber(n: number, locale: string, digits: number): string {
  try {
    return new Intl.NumberFormat(locale, {
      useGrouping: "always" as unknown as boolean,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(n);
  } catch {
    return n.toFixed(digits);
  }
}
