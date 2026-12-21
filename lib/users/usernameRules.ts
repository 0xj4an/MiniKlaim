/**
 * The username rule the server enforces (app/api/users/[address]/username):
 * 3 to 20 of a-z, 0-9 and _. The client checks it while the player types so
 * a bad name is explained before Save, with a fixed-up name to try.
 */
export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

export type UsernameIssue =
  | { kind: "space" }
  | { kind: "symbol"; chars: string[] }
  | { kind: "caps" }
  | { kind: "long"; n: number }
  | { kind: "short" };

/**
 * The first rule the value breaks, in the order the player should fix them.
 * "short" only when `final` (after blur or Save), so it does not nag while
 * the name is still being typed.
 */
export function usernameIssue(
  value: string,
  { final = false }: { final?: boolean } = {},
): UsernameIssue | null {
  if (/\s/.test(value)) return { kind: "space" };
  const symbols: string[] = [];
  for (const ch of value) {
    if (!/[A-Za-z0-9_]/.test(ch) && !symbols.includes(ch)) symbols.push(ch);
  }
  if (symbols.length > 0) return { kind: "symbol", chars: symbols.slice(0, 3) };
  if (/[A-Z]/.test(value)) return { kind: "caps" };
  const n = [...value].length;
  if (n > USERNAME_MAX) return { kind: "long", n };
  if (final && n < USERNAME_MIN) return { kind: "short" };
  return null;
}

/**
 * A name that follows the rule, built from what the player typed: accents
 * off, lowercase, spaces, dots and hyphens to _, anything else dropped, no
 * double or edge _, at most 20. Null when it would not help.
 */
export function suggestUsername(value: string): string | null {
  const base = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s.-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, USERNAME_MAX)
    .replace(/_+$/g, "");
  if (base.length < USERNAME_MIN || base === value) return null;
  return USERNAME_RE.test(base) ? base : null;
}
