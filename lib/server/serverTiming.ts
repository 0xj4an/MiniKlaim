/**
 * Adds `Server-Timing: app;dur=<ms>` to a route's answer: the time from the
 * handler's start to its Response. The phone reads it from resource timing
 * (lib/client/uiTelemetry), so a slow call can be split into server time and
 * the rest (queue, connect, upload on a weak link, download).
 *
 * Only a duration under one fixed name: no route, id or wallet goes into the
 * header, because the phone sends it to PostHog.
 *
 * Caddy's own clock starts at the first byte, so for a large POST the upload
 * counts as "server" time there; this one starts once Next hands the request
 * to the handler (the body may still be arriving while the handler reads it).
 */
export function withServerTiming<A extends unknown[]>(
  handler: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const started = performance.now();
    const res = await handler(...args);
    try {
      res.headers.append(
        "Server-Timing",
        `app;dur=${Math.round(performance.now() - started)}`,
      );
    } catch {
      // Immutable headers (a fetched or redirect Response): answer without it.
    }
    return res;
  };
}
