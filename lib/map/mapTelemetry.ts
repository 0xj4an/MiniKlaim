"use client";

import * as Sentry from "@sentry/nextjs";
import { track, trackLimited } from "@/lib/analytics";
import { createLogger } from "@/lib/logger";
import {
  causeOf,
  shouldRaiseToSentry,
  type FailureStage,
} from "@/lib/map/mapFailureKind";
import {
  isStalled,
  MAP_STALL_MS,
  stalledStage,
  type MapProgress,
} from "@/lib/map/mapWatchdog";
import { forgetMapTier, resolveMapTier, type MapTier } from "@/lib/map/tier";

const log = createLogger("map");

/**
 * Everything the map rollout is watched through, in one place.
 *
 * Three renderers now serve three groups of phones, and only one of those
 * groups is the team's own. So the question is not whether a map crashes, it
 * is which tier a phone landed in, whether it was probed or remembered, how
 * long the map took, and at which stage it gave up. A crash report alone
 * cannot answer any of those.
 *
 * Both sinks are used on purpose, because they answer different questions.
 * PostHog has the player and the counts, so "what share of phones on gl1
 * never see a map" is a query. Sentry has the stack and the device, so "what
 * exactly threw on this one" is a click. The tier is a Sentry tag rather
 * than only an event property, since a tag can be searched and grouped on,
 * which is what turns an unrelated crash into "all of these are grid".
 */

export type MapEngine = "maplibre" | "grid";
export type { FailureStage };

let tagged = false;

/**
 * Resolve the tier and stamp it on Sentry, once per page load. Every later
 * error in the session carries it, including errors that have nothing to do
 * with the map: that is the point, because "this only happens on grid" is a
 * conclusion no map-specific event could reach.
 */
export function initMapTelemetry(): MapTier {
  const decision = resolveMapTier();
  if (tagged) return decision.tier;
  tagged = true;

  Sentry.setTag("map.tier", decision.tier);
  Sentry.setTag("map.tier_source", decision.source);
  Sentry.setTag("map.webgl", String(decision.webgl));
  // The GPU string is what driver blacklists key on, so it is the field that
  // explains a whole cluster of reports at once. Null on browsers that treat
  // it as fingerprinting, which is itself worth seeing.
  Sentry.setTag("map.renderer", decision.renderer ?? "unknown");
  Sentry.setContext("map", {
    tier: decision.tier,
    source: decision.source,
    reason: decision.reason,
    webgl: decision.webgl,
    renderer: decision.renderer,
    maxTextureSize: decision.maxTextureSize,
    decidedAt: new Date(decision.decidedAt).toISOString(),
  });

  track("map_tier_resolved", {
    tier: decision.tier,
    source: decision.source,
    reason: decision.reason,
    webgl: decision.webgl,
    renderer: decision.renderer,
    max_texture_size: decision.maxTextureSize,
  });

  return decision.tier;
}

export function mapRenderStarted(
  tier: MapTier,
  engine: MapEngine,
  path: string,
): void {
  failed.delete(path);
  Sentry.addBreadcrumb({
    category: "map",
    level: "info",
    message: `render started on ${engine}`,
    data: { tier, engine, path },
  });
}

/**
 * Maps that have drawn at least once on this page load.
 *
 * MapLibre keeps fetching after the map is up: tiles as you pan, sprites,
 * glyphs. Any of those failing raises `map.on("error")`, and every one of
 * those was being reported as a render failure. On 6 Nov 2026 that read as 42
 * failures, which is the number we would have used to decide whether to pay
 * for a tile host. Cross-checking against `map_render_ready` showed 5 of the
 * 6 affected players had a working map; the one with 33 "failures" had loaded
 * the map twice. One player out of 303 actually went without a map.
 *
 * So after a map is ready, a tile that fails is a degraded basemap, not a
 * failed render: it gets counted, and it stops paging.
 */
const drawn = new Set<string>();

/**
 * Maps already counted as failed since they last started.
 *
 * MapLibre raises one error per request, so a phone that lost signal while
 * the first four tiles and the sprite were loading sent five failures for one
 * map in 0.4 s (1 Jan 2027: that one map was 5 of the day's 9, and it drew
 * 60 ms later). One failed render is one event; the rest stay in the log.
 */
const failed = new Set<string>();

export function mapRenderReady(
  tier: MapTier,
  engine: MapEngine,
  path: string,
  ms: number,
): void {
  drawn.add(path);
  Sentry.addBreadcrumb({
    category: "map",
    level: "info",
    message: `render ready in ${Math.round(ms)}ms`,
    data: { tier, engine, path },
  });
  track("map_render_ready", { tier, engine, path, ms: Math.round(ms) });
}

/**
 * A map that did not draw. The stage matters more than the message: `import`
 * is a bundle or network problem, `construct` is the GPU refusing, `style` is
 * the tile host, `draw` is a live failure after a working start. Only one of
 * those is a reason to move the player to another tier.
 */
/**
 * Start a clock on a map that is about to be built, and report it if it is
 * still blank when the clock runs out. Returns the function to call once the
 * map has drawn or failed; calling it stops the clock, so a map that finishes
 * either way is never reported.
 *
 * This is the only signal for a map that neither draws nor throws, which is
 * what a player means by "the map did not load".
 */
export function watchMapRender(
  tier: MapTier,
  engine: MapEngine,
  path: string,
  progress: () => MapProgress | null,
): () => void {
  if (typeof window === "undefined") return () => {};
  const startedAt = Date.now();
  const timer = window.setTimeout(() => {
    const ms = Date.now() - startedAt;
    if (!isStalled(startedAt, Date.now())) return;
    const stage = stalledStage(progress());
    log.warn("map still blank", { tier, engine, path, stage, ms });
    Sentry.addBreadcrumb({
      category: "map",
      level: "warning",
      message: `still blank after ${ms}ms at ${stage}`,
      data: { tier, engine, path },
    });
    track("map_render_stalled", { tier, engine, path, stage, ms });
  }, MAP_STALL_MS);
  return () => window.clearTimeout(timer);
}

export function mapRenderFailed(
  tier: MapTier,
  engine: MapEngine,
  path: string,
  stage: FailureStage,
  error: unknown,
): void {
  const message = messageOf(error);
  // What gave up, as opposed to when. See lib/map/mapFailureKind.
  const cause = causeOf(message);

  // The map is already on screen, so this is a tile or a sprite, not a map
  // that never drew. See `drawn` above for the count that made this obvious.
  if (drawn.has(path)) {
    log.warn("map asset failed after render", { tier, path, cause, message });
    // A handful per visit. One phone without signal asked for the same
    // tile 37 times in a run and sent 37 of these (584 events from 13
    // players in a week), which made the count a measure of one player's
    // coverage.
    trackLimited("map_tiles_degraded", {
      tier,
      path,
      cause,
      message: message.slice(0, 200),
    });
    return;
  }

  log.error("map render failed", { tier, engine, path, stage, cause, message });

  // Only the count is once per map: Sentry and the tier reset below still
  // see every failure, so a worker error right after a failed tile is kept.
  if (!failed.has(path)) {
    failed.add(path);
    track("map_render_failed", {
      tier,
      engine,
      path,
      stage,
      cause,
      message: message.slice(0, 200),
    });
  }

  // A phone that lost signal mid-run is not a bug anyone can fix, and it
  // would arrive for every player who runs through a tunnel. It stays a
  // count. See lib/map/mapFailureKind.ts.
  if (shouldRaiseToSentry(stage, message)) {
    Sentry.withScope((scope) => {
      scope.setTag("map.stage", stage);
      scope.setTag("map.engine", engine);
      scope.setTag("map.cause", cause);
      // One issue per tier, stage and cause. Stage alone was not enough: the
      // worker failing to load and the tile host refusing both happen at
      // `style`, so they shared MINIKLAIM-1R and its title flipped between
      // them, which is how a worker error got chased as a tile problem.
      scope.setFingerprint(["map-render-failed", tier, engine, stage, cause]);
      scope.setContext("mapFailure", {
        tier,
        engine,
        path,
        stage,
        cause,
        message,
      });
      Sentry.captureException(
        error instanceof Error ? error : new Error(message),
      );
    });
  } else {
    Sentry.addBreadcrumb({
      category: "map",
      level: "warning",
      message: `style request did not complete: ${message.slice(0, 120)}`,
      data: { tier, engine, path },
    });
  }

  // A GPU that refused to build the map contradicts the tier it was given.
  // Keeping that answer for a week would repeat the failure on every load,
  // and the player cannot clear it themselves.
  if (stage === "construct" && tier !== "grid") {
    track("map_tier_forgotten", { tier, reason: `construct-failed-${engine}` });
    forgetMapTier();
  }
}

export function mapContextLost(tier: MapTier, path: string): void {
  Sentry.addBreadcrumb({
    category: "map",
    level: "warning",
    message: "webgl context lost",
    data: { tier, path },
  });
  track("map_context_lost", { tier, path });
}

/**
 * The context came back and MapLibre redrew. Paired with `mapContextLost`:
 * a loss with no restore after it is a map that stayed blank.
 */
export function mapContextRestored(tier: MapTier, path: string): void {
  Sentry.addBreadcrumb({
    category: "map",
    level: "info",
    message: "webgl context restored",
    data: { tier, path },
  });
  track("map_context_restored", { tier, path });
}

export function mapNoticeDismissed(tier: MapTier, path: string): void {
  track("map_notice_dismissed", { tier, path });
}

export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error).slice(0, 200);
  } catch {
    return "unknown error";
  }
}

/** Test seam: allow the Sentry tags to be set again. */
export function resetMapTelemetry(): void {
  tagged = false;
  failed.clear();
  drawn.clear();
}
