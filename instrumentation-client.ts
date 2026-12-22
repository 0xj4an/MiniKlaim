import * as Sentry from "@sentry/nextjs";
import { analyticsSession, initAnalytics, track } from "@/lib/analytics";
import { installStaleChunkReload } from "@/lib/client/chunkReload";
import { installHeadWatch } from "@/lib/client/headWatch";
import { sentryInitOptions } from "@/lib/sentryOptions";

// Before React. Wagmi reconnects in an effect and the iOS bridge can reject
// postMessage in that same turn. PostHogProvider used to init later, so those
// rejections reached Sentry and never became a PostHog $exception.
Sentry.init({
  ...sentryInitOptions(),
  // Errors raised without signal wait in IndexedDB and go out later, with the
  // SDK's own back-off (5 s up to an hour). A short queue: the first errors
  // of a bad patch say what the rest repeat, and a phone coming back online
  // should not hit /monitoring with a burst.
  transport: (options) =>
    Sentry.makeBrowserOfflineTransport(Sentry.makeFetchTransport)({
      ...options,
      maxQueueSize: 10,
      flushAtStartup: true,
    }),
});
initAnalytics();
// The same session in both tools, so an error leads to what the player did.
Sentry.addEventProcessor((event) => {
  const session = analyticsSession();
  if (!session) return event;
  return {
    ...event,
    tags: { ...event.tags, posthog_session: session.id },
    contexts: {
      ...event.contexts,
      posthog: { session: session.id, replay: session.replayUrl ?? "not recorded" },
    },
  };
});
installHeadWatch((crumb) => Sentry.addBreadcrumb(crumb));
installStaleChunkReload(() =>
  track("stale_chunk_reload", { path: window.location.pathname }),
);

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
