/** The numbers of one stay on one screen, apart from the DOM so they can be tested. */

export type Shift = { value: number; at: number; element: string | null; size: number };

/** Taps this close in time and place are one burst. */
const RAGE_TAPS = 3;
const RAGE_WINDOW_MS = 1_200;
const RAGE_RADIUS_PX = 40;
/** Names kept in tap_map. */
export const TAP_MAP_SIZE = 10;
/** Calls faster than this are not worth naming. */
const SLOWEST_FROM_MS = 1_000;
/** CLS session window, as web.dev defines it. */
const SHIFT_GAP_MS = 1_000;
const SHIFT_WINDOW_MS = 5_000;
/** The opening of a screen, for counting the reads it fires (B108). */
export const OPEN_WINDOW_MS = 5_000;

export type VisitSummary = {
  screen: string;
  visible_sec: number;
  taps: number;
  tap_map?: Record<string, number>;
  first_tap_ms?: number;
  dead_taps?: number;
  rage_taps?: number;
  disabled_taps?: number;
  scroll_pct?: number;
  layout_shift?: number;
  shift_el?: string;
  api_errors?: number;
  slowest_api?: string;
  slowest_api_ms?: number;
  /** Own API calls that started in the first 5 s of the stay (B108). */
  api_open_calls?: number;
  /** Most of those running at the same moment. */
  api_open_peak?: number;
};

export class ScreenVisit {
  private taps = 0;
  private readonly tapMap = new Map<string, number>();
  private firstTapMs: number | null = null;
  private dead = 0;
  private rage = 0;
  private disabled = 0;
  private scrollPct = 0;
  private apiErrors = 0;
  private slowest: { route: string; ms: number } | null = null;
  private readonly openSpans: Array<[number, number]> = [];
  private burst: { name: string; x: number; y: number; at: number; n: number } | null = null;
  private window = { value: 0, start: 0, last: 0, biggest: null as Shift | null };
  private worst = { value: 0, element: null as string | null };

  constructor(
    readonly screen: string,
    readonly startedAt: number,
  ) {}

  /** Counts a tap; true when it completes a burst on the same control. */
  tap(name: string, x: number, y: number, at: number): boolean {
    this.taps += 1;
    this.tapMap.set(name, (this.tapMap.get(name) ?? 0) + 1);
    this.firstTapMs ??= at - this.startedAt;
    const b = this.burst;
    const same =
      b !== null &&
      b.name === name &&
      at - b.at <= RAGE_WINDOW_MS &&
      Math.hypot(x - b.x, y - b.y) <= RAGE_RADIUS_PX;
    this.burst = same ? { ...b, n: b.n + 1 } : { name, x, y, at, n: 1 };
    if (this.burst.n !== RAGE_TAPS) return false;
    this.rage += 1;
    return true;
  }

  deadTap(): void {
    this.dead += 1;
  }

  disabledTap(): void {
    this.disabled += 1;
  }

  scrolled(pct: number): void {
    this.scrollPct = Math.max(this.scrollPct, Math.min(100, Math.round(pct)));
  }

  api(
    route: string,
    ms: number,
    status: number,
    span?: { start: number; end: number },
  ): void {
    if (status >= 500) this.apiErrors += 1;
    if (
      span &&
      span.start >= this.startedAt &&
      span.start - this.startedAt < OPEN_WINDOW_MS
    ) {
      this.openSpans.push([span.start, Math.max(span.end, span.start)]);
    }
    if (ms >= SLOWEST_FROM_MS && ms > (this.slowest?.ms ?? 0)) {
      this.slowest = { route, ms: Math.round(ms) };
    }
  }

  shift(s: Shift): void {
    const w = this.window;
    const joins =
      w.value > 0 && s.at - w.last < SHIFT_GAP_MS && s.at - w.start < SHIFT_WINDOW_MS;
    this.window = joins
      ? {
          value: w.value + s.value,
          start: w.start,
          last: s.at,
          biggest: (w.biggest?.size ?? 0) >= s.size ? w.biggest : s,
        }
      : { value: s.value, start: s.at, last: s.at, biggest: s };
    if (this.window.value > this.worst.value) {
      this.worst = { value: this.window.value, element: this.window.biggest?.element ?? null };
    }
  }

  /** What to send, or null for a stay too short to say anything. */
  summary(now: number): VisitSummary | null {
    const visibleMs = now - this.startedAt;
    if (visibleMs < 1_000 && this.taps === 0) return null;
    const shift = Math.round(this.worst.value * 1_000) / 1_000;
    return {
      screen: this.screen,
      visible_sec: Math.round(visibleMs / 1_000),
      taps: this.taps,
      ...(this.tapMap.size > 0 ? { tap_map: this.topTaps() } : {}),
      ...(this.firstTapMs !== null ? { first_tap_ms: Math.round(this.firstTapMs) } : {}),
      ...(this.dead > 0 ? { dead_taps: this.dead } : {}),
      ...(this.rage > 0 ? { rage_taps: this.rage } : {}),
      ...(this.disabled > 0 ? { disabled_taps: this.disabled } : {}),
      ...(this.scrollPct > 0 ? { scroll_pct: this.scrollPct } : {}),
      ...(shift > 0 ? { layout_shift: shift } : {}),
      ...(shift > 0 && this.worst.element ? { shift_el: this.worst.element } : {}),
      ...(this.apiErrors > 0 ? { api_errors: this.apiErrors } : {}),
      ...(this.slowest
        ? { slowest_api: this.slowest.route, slowest_api_ms: this.slowest.ms }
        : {}),
      ...(this.openSpans.length > 0
        ? { api_open_calls: this.openSpans.length, api_open_peak: this.openPeak() }
        : {}),
    };
  }

  /** Most open-window calls in flight at once. */
  private openPeak(): number {
    const edges: Array<[number, number]> = [];
    for (const [start, end] of this.openSpans) edges.push([start, 1], [end, -1]);
    // An end at the same moment as a start frees its slot first.
    edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let now = 0;
    let peak = 0;
    for (const [, d] of edges) {
      now += d;
      peak = Math.max(peak, now);
    }
    return peak;
  }

  private topTaps(): Record<string, number> {
    return Object.fromEntries(
      [...this.tapMap].sort((a, b) => b[1] - a[1]).slice(0, TAP_MAP_SIZE),
    );
  }
}
