/**
 * Theme values shared by the server layout, the inline head script and the
 * client store (lib/theme). No "use client": the layout reads the cookie.
 */
export type ThemePick = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_KEY = "mk-theme";
export const THEME_COOKIE = "mk-theme";

/** Browser bar color per theme: brand orange in light, the dark bg in dark. */
export const THEME_COLOR: Record<ResolvedTheme, string> = {
  light: "#F2541B",
  dark: "#0F1424",
};

export function isThemePick(v: unknown): v is ThemePick {
  return v === "auto" || v === "light" || v === "dark";
}

export function resolveTheme(pick: ThemePick, phoneDark: boolean): ResolvedTheme {
  if (pick === "auto") return phoneDark ? "dark" : "light";
  return pick;
}

/**
 * Runs in <head> before the first paint: reads the pick (storage, then the
 * cookie) and the phone setting, and sets data-theme on <html>, so a dark
 * phone never flashes the light page. Kept tiny and dependency free; any
 * error leaves the server's attribute (or the CSS media fallback) in place.
 */
export const themeHeadScript = `(function(){try{var p=null;try{p=localStorage.getItem("${THEME_KEY}")}catch(e){}if(p!=="auto"&&p!=="light"&&p!=="dark"){var m=document.cookie.match(/(?:^|;\\s*)${THEME_COOKIE}=(auto|light|dark)/);p=m?m[1]:"auto"}var d=p==="dark"||(p==="auto"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=d?"dark":"light";document.documentElement.setAttribute("data-theme",r);if(p!=="auto"){var c=r==="dark"?"${THEME_COLOR.dark}":"${THEME_COLOR.light}";var t=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<t.length;i++)t[i].setAttribute("content",c)}}catch(e){}})();`;
