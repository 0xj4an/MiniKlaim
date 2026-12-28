import * as Sentry from "@sentry/nextjs";
import { takeLimitedSlot, track, trackOnLeave } from "@/lib/analytics";
import { apiRoute, elementName, screenName, textKey } from "@/lib/client/uiNames";
import { reportServerError } from "@/lib/client/sentryReport";
import { originFromTiming } from "@/lib/net/responseOrigin";
import { noteRequest, noteScreen } from "@/lib/client/supportContext";
import { ScreenVisit } from "@/lib/client/uiVisit";
import { referralSource } from "@/lib/referralInput";
import { isHandoff, withoutHandoff } from "@/lib/client/ref";
import { isMiniPay } from "@/lib/minipay";

/**
 * Measures how each screen behaves in the player's hands: what they tap, what
 * does not answer, what moves under the finger and what they wait for. One
 * `screen_left` per stay, plus a few capped events for the bad moments.
 *
 * Built for weak phones: everything is counted in memory, there is no timer
 * and no observer on the page between taps, and the only work per tap is
 * finding the control's name.
 *
 * What it never sends: text on screen, places, usernames or addresses. See
 * lib/client/uiNames for how a control gets its name.
 */

const CONTROL =
  'a[href],button,input,select,textarea,summary,label,[role="button"],[role="radio"],[role="tab"],[role="switch"],[data-ui]';
const FIELD = "input,select,textarea,label";
/** Chosen already: tapping it again rightly does nothing. */
const CURRENT =
  '[aria-checked="true"],[aria-selected="true"],[aria-pressed="true"],[aria-current]';
const MAP = "canvas,.maplibregl-map";

/** A control has this long to show something after a tap. */
const RESPONSE_MS = 1_000;
const SLOW_API_MS = 3_000;
/** A player who switches apps all day does not send one event per switch. */
const VISITS_PER_SESSION = 60;
/** Reported by their own call sites, which can also read the Via header. */
// These callers read the response's Via header and report themselves, so a
// 5xx made by a proxy between the phone and Caddy can be told from ours.
const REPORTED_ELSEWHERE = new Set(["/api/hexes", "/api/runs/[id]/claim", "/api/drops/heat"]);

let visit: ScreenVisit | null = null;
let screen = "";
let installed = false;
/** Requests that overlap a time in the background look slow and are not. */
let shownSince = 0;
let cancelWatch: (() => void) | null = null;

/** Call on every route change, with the pathname. */
export function enterScreen(pathname: string): void {
  if (typeof window === "undefined") return;
  const next = screenName(pathname);
  noteScreen(next);
  if (!installed) {
    installed = true;
    install();
    reportLanding(pathname);
    // The first stay starts with the page, not with hydration.
    visit = document.visibilityState === "visible" ? new ScreenVisit(next, 0) : null;
    screen = next;
    return;
  }
  // One player's page to another's keeps the template and is still a new stay.
  cancelWatch?.();
  leave(false);
  screen = next;
  if (document.visibilityState === "visible") visit = new ScreenVisit(next, performance.now());
}

function leave(unloading: boolean): void {
  const summary = visit?.summary(performance.now());
  visit = null;
  if (!summary) return;
  if (!takeLimitedSlot("screen_left", VISITS_PER_SESSION).send) return;
  if (unloading) trackOnLeave("screen_left", summary);
  else track("screen_left", summary);
}

function install(): void {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      cancelWatch?.();
      leave(true);
    } else {
      shownSince = performance.now();
      visit ??= new ScreenVisit(screen, shownSince);
    }
  });
  window.addEventListener("pagehide", () => leave(true));
  // Capture phase on window: a handler that stops the event cannot hide it.
  window.addEventListener("click", onClick, { capture: true, passive: true });
  // A disabled button gets no click, only the pointer events before it.
  window.addEventListener("pointerup", onPointerUp, { capture: true, passive: true });
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  observe("layout-shift", onShift);
  observe("resource", onResource);
}

function observe(type: string, onEntry: (e: PerformanceEntry) => void): void {
  try {
    if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
    new PerformanceObserver((list) => list.getEntries().forEach(onEntry)).observe({
      type,
      buffered: true,
    });
  } catch {
    // An old WebView: this measure is missing, the rest still counts.
  }
}

function tapped(name: string, e: MouseEvent): void {
  Sentry.addBreadcrumb({ category: "ui.tap", message: name, level: "info" });
  if (!visit?.tap(name, e.clientX, e.clientY, performance.now())) return;
  const slot = takeLimitedSlot("ui_rage_tap");
  if (slot.send) {
    track("ui_rage_tap", { screen, control: name, ...(slot.capped ? { capped: true } : {}) });
  }
}

function deadTap(control: string, kind: "disabled" | "no_response" | "not_control"): void {
  if (kind === "disabled") visit?.disabledTap();
  else visit?.deadTap();
  const slot = takeLimitedSlot("ui_dead_tap");
  if (slot.send) {
    track("ui_dead_tap", { screen, control, kind, ...(slot.capped ? { capped: true } : {}) });
  }
}

function onClick(e: MouseEvent): void {
  // Clicks the app makes itself have no pointer behind them.
  if (!e.isTrusted || !(e.target instanceof Element)) return;
  const target = e.target;
  const control = target.closest(CONTROL);
  if (!control) {
    // The map is panned and tapped all the time; its taps are not misses.
    if (target.closest(MAP)) return tapped("map", e);
    // Words or a card that a finger went for. A tap on empty space is not.
    const card = target.closest('[class*="mk-"]');
    const name = target.childElementCount <= 3 ? textKey(target, screen) : null;
    if (!name && !card) return;
    const found = name ?? elementName(card ?? target, screen);
    watchResponse(found, "not_control");
    return;
  }
  const name = elementName(control, screen);
  tapped(name, e);
  const link = control.closest<HTMLAnchorElement>("a[href]");
  if (link) {
    if (link.origin === location.origin && link.pathname === "/run") {
      track("run_cta_tapped", { screen, control: name });
    }
    // Leaves for another app or tab: nothing changes on this page.
    if (link.origin !== location.origin || link.target === "_blank") return;
  }
  // Fields answer with the keyboard, and a chosen option has nothing to do.
  if (control.matches(FIELD) || control.matches(CURRENT)) return;
  watchResponse(name, "no_response");
}

function onPointerUp(e: PointerEvent): void {
  if (!e.isTrusted || !(e.target instanceof Element)) return;
  const button = e.target.closest<HTMLButtonElement>("button:disabled");
  if (!button) return;
  const name = elementName(button, screen);
  tapped(name, e);
  deadTap(name, "disabled");
}

/** Counts a dead tap unless something changes on the page within a second. */
function watchResponse(name: string, kind: "no_response" | "not_control"): void {
  cancelWatch?.();
  const stop = () => {
    window.clearTimeout(timer);
    observer.disconnect();
    window.removeEventListener("scroll", stop, true);
    window.removeEventListener("blur", stop);
    cancelWatch = null;
  };
  const observer = new MutationObserver(stop);
  const timer = window.setTimeout(() => {
    stop();
    deadTap(name, kind);
  }, RESPONSE_MS);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  window.addEventListener("scroll", stop, { capture: true, passive: true });
  // The wallet sheet or a share sheet took over.
  window.addEventListener("blur", stop);
  cancelWatch = stop;
}

let scrollReadAt = 0;
function onScroll(e: Event): void {
  // Reading heights forces a layout, so at most four times a second.
  if (!visit || e.target !== document || e.timeStamp - scrollReadAt < 250) return;
  scrollReadAt = e.timeStamp;
  const doc = document.documentElement;
  if (doc.scrollHeight <= window.innerHeight) return;
  visit.scrolled(((window.scrollY + window.innerHeight) / doc.scrollHeight) * 100);
}

type LayoutShiftEntry = PerformanceEntry & {
  value: number;
  hadRecentInput: boolean;
  sources?: Array<{ node: Node | null; currentRect: DOMRectReadOnly }>;
};

function onShift(entry: PerformanceEntry): void {
  const shift = entry as LayoutShiftEntry;
  if (!visit || shift.hadRecentInput || shift.startTime < visit.startedAt) return;
  let size = 0;
  let node: Node | null = null;
  for (const s of shift.sources ?? []) {
    const area = s.currentRect.width * s.currentRect.height;
    if (s.node && area > size) {
      size = area;
      node = s.node;
    }
  }
  const el = node instanceof Element ? node : (node?.parentElement ?? null);
  visit.shift({
    value: shift.value,
    at: shift.startTime,
    element: el ? elementName(el, screen) : null,
    size,
  });
}

/**
 * Where a slow call's time went: before the request left (queue, DNS,
 * connect), until the first byte back (upload, network, server), the server's
 * own part (Server-Timing app, lib/server/serverTiming) and the download.
 * Fields the WebView does not give are left out, never sent as 0.
 */
export function slowCallSplit(res: PerformanceResourceTiming): {
  wait_ms?: number;
  ttfb_ms?: number;
  server_ms?: number;
  download_ms?: number;
} {
  const out: { wait_ms?: number; ttfb_ms?: number; server_ms?: number; download_ms?: number } = {};
  if (res.requestStart > 0) {
    out.wait_ms = Math.round(res.requestStart - res.startTime);
    if (res.responseStart >= res.requestStart) out.ttfb_ms = Math.round(res.responseStart - res.requestStart);
  }
  if (res.responseStart > 0 && res.responseEnd >= res.responseStart) {
    out.download_ms = Math.round(res.responseEnd - res.responseStart);
  }
  const app = (res.serverTiming ?? []).find((t) => t.name === "app");
  if (app) out.server_ms = Math.round(app.duration);
  return out;
}

function onResource(entry: PerformanceEntry): void {
  const res = entry as PerformanceResourceTiming & { responseStatus?: number };
  if (!res.name.startsWith(`${location.origin}/api/`)) return;
  const path = res.name.slice(location.origin.length);
  const route = apiRoute(path);
  // Older WebViews do not tell the status; 0 there means unknown.
  const status = res.responseStatus ?? 0;
  noteRequest(path, route, res.responseStatus ?? null, res.responseEnd || res.startTime);
  const foreground = res.startTime >= shownSince && document.visibilityState === "visible";
  visit?.api(route, foreground ? res.duration : 0, status, {
    start: res.startTime,
    end: res.responseEnd || res.startTime + res.duration,
  });
  if (status >= 500 && !REPORTED_ELSEWHERE.has(route)) {
    reportServerError(route, status, "not-read", originFromTiming(res.serverTiming));
  }
  if (!foreground || res.duration < SLOW_API_MS) return;
  const slot = takeLimitedSlot("ui_api_slow");
  if (slot.send) {
    track("ui_api_slow", {
      screen,
      route,
      ms: Math.round(res.duration),
      status,
      ...slowCallSplit(res),
      ...(slot.capped ? { capped: true } : {}),
    });
  }
}

function reportLanding(pathname: string): void {
  const query = new URLSearchParams(window.location.search);
  const hasRef = query.has("ref");
  if (isHandoff(window.location.search)) reportHandoff(pathname, hasRef);
  const surface = pathname.startsWith("/r/")
    ? "run"
    : pathname.startsWith("/p/")
      ? "profile"
      : "other";
  if (surface === "other" && !hasRef) return;
  track("referral_landing_viewed", {
    surface,
    has_ref: hasRef,
    src: referralSource(query.get("src")) ?? "none",
  });
}

/**
 * A tap on "Open in MiniPay" from another browser landed (PlayCta adds
 * ?via=handoff). Backend saw taps with nothing arriving in MiniPay; this
 * counts the arrivals. `via` is dropped from the address bar afterwards.
 */
function reportHandoff(pathname: string, hasRef: boolean): void {
  track("minipay_handoff_opened", {
    page: pathname.startsWith("/r/")
      ? "run"
      : pathname.startsWith("/p/")
        ? "profile"
        : pathname.startsWith("/c/")
          ? "crew"
          : "other",
    has_ref: hasRef,
    in_minipay: isMiniPay(),
  });
  try {
    window.history.replaceState(window.history.state, "", withoutHandoff(window.location.href));
  } catch {
    // Keep the URL as it is.
  }
}
