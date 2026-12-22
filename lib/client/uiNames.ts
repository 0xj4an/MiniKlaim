import { dictionaries } from "@/lib/i18nDict";

/**
 * Names for screens, controls and API routes that are safe to send to
 * analytics: a route template, an i18n key or a tag, never what is written on
 * the screen. Text can hold a player's name, an address or a city, so it is
 * only used here to look up which translation key produced it.
 */

/** Screens with a fixed path. Anything else is a template or "other". */
const SCREENS = new Set([
  "/",
  "/run",
  "/me",
  "/stats",
  "/community",
  "/about",
  "/privacy",
  "/terms",
  "/support",
  "/dashboard",
]);

export function screenName(pathname: string): string {
  if (SCREENS.has(pathname)) return pathname;
  if (pathname.startsWith("/p/")) return "/p/[username]";
  if (pathname.startsWith("/r/")) return "/r/[id]";
  return "other";
}

/** Routes whose next segment is a parameter: app/api/<path>/[param]. */
const PARAM_UNDER: Record<string, string> = {
  "/api/challenges": "[id]",
  "/api/profile": "[username]",
  "/api/users": "[address]",
  "/api/runs": "[id]",
  "/api/onchain/badges": "[id]",
  "/api/onchain/hexes": "[id]",
  "/api/league": "[groupId]",
};
const FIXED = new Set(["/api/challenges/current", "/api/league/me", "/api/league/result"]);

/** `/api/users/0x.../badges?x=1` as `/api/users/[address]/badges`. */
export function apiRoute(pathname: string): string {
  let route = "";
  for (const seg of (pathname.split("?")[0] ?? "").split("/").filter(Boolean)) {
    const param = FIXED.has(`${route}/${seg}`) ? undefined : PARAM_UNDER[route];
    // A route folder is lowercase words; anything else is data.
    route += `/${param ?? (/^[a-z][a-z-]*$/.test(seg) ? seg : "[id]")}`;
  }
  return route || "/";
}

/** Shorter fixed parts of a template match too much ("{n} km"). */
const MIN_TEMPLATE_CHARS = 5;

type Template = { key: string; head: string; tail: string };
let exact: Map<string, string[]> | null = null;
let templates: Template[] = [];

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Built on the first tap, not at load: about 900 keys in two languages. */
function buildIndex(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  templates = [];
  for (const dict of Object.values(dictionaries)) {
    for (const [key, raw] of Object.entries(dict)) {
      const text = clean(raw);
      const open = text.indexOf("{");
      if (open === -1) {
        const keys = map.get(text) ?? [];
        if (text && !keys.includes(key)) map.set(text, [...keys, key]);
        continue;
      }
      const head = text.slice(0, open);
      const tail = text.slice(text.lastIndexOf("}") + 1);
      if (head.length + tail.length >= MIN_TEMPLATE_CHARS) {
        templates.push({ key, head, tail });
      }
    }
  }
  // The most specific template first.
  templates.sort((a, b) => b.head.length + b.tail.length - a.head.length - a.tail.length);
  return map;
}

/**
 * The translation key that wrote this text, in either language, or null. Many
 * keys share a text ("Stats", "Back"): one of this screen's wins.
 */
export function i18nKeyOf(text: string | null | undefined, screen = ""): string | null {
  if (!text) return null;
  const t = clean(text);
  if (!t || t.length > 200) return null;
  exact ??= buildIndex();
  const hits = exact.get(t) ?? exact.get(t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.!?)]+$/gu, ""));
  if (hits) {
    const area = screen === "/" ? "home." : `${screen.split("/")[1] ?? ""}.`;
    return hits.find((key) => key.startsWith(area)) ?? hits[0] ?? null;
  }
  for (const { key, head, tail } of templates) {
    if (t.length > head.length + tail.length && t.startsWith(head) && t.endsWith(tail)) return key;
  }
  return null;
}

/** Where a link goes: an app screen, an API route or an outside host. */
export function linkName(href: string, origin: string): string {
  try {
    const url = new URL(href, origin);
    if (url.origin === origin) return `link:${screenName(url.pathname)}`;
    return url.protocol === "https:" || url.protocol === "http:"
      ? `link:${url.hostname}`
      : `link:${url.protocol.replace(":", "")}`;
  } catch {
    return "link";
  }
}

/** Tag plus our own component classes (mk-btn, mk-tile), which are static. */
function tagName(el: Element): string {
  const mk = Array.from(el.classList).find((c) => /^mk-[a-z-]+$/.test(c));
  return mk ? `${el.tagName.toLowerCase()}.${mk}` : el.tagName.toLowerCase();
}

/** How many descendants to try before giving up on a name. */
const MAX_PARTS = 12;

/** The i18n key of an element: its label, its text, or a part of its text. */
export function textKey(el: Element, screen: string): string | null {
  const direct =
    i18nKeyOf(el.getAttribute("aria-label"), screen) ?? i18nKeyOf(el.textContent, screen);
  if (direct) return direct;
  let tried = 0;
  for (const part of Array.from(el.querySelectorAll("*"))) {
    if (part.childElementCount > 0) continue;
    if (++tried > MAX_PARTS) break;
    const key = i18nKeyOf(part.textContent, screen);
    if (key) return key;
  }
  return null;
}

/** A safe name for an element: data-ui, i18n key, link target, or tag. */
export function elementName(el: Element, screen: string): string {
  const own = el.getAttribute("data-ui");
  if (own) return own;
  const key = textKey(el, screen);
  if (key) return key;
  const href = el.tagName === "A" ? el.getAttribute("href") : null;
  if (href) return linkName(href, location.origin);
  return tagName(el);
}
