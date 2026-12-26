import * as Sentry from "@sentry/nextjs";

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
    let res: Response;
    try {
      res = await handler(...args);
    } catch (err) {
      // Next would answer a throw with a bare 500 and report it through
      // onRequestError. Answer the same 500 here so it still carries `app`:
      // without it the phone reads an empty serverTiming list and files a
      // real crash as a proxy cut (B115), which mails nobody.
      console.error(err);
      Sentry.captureException(err, {
        mechanism: { type: "withServerTiming", handled: false },
      });
      res = new Response(null, { status: 500 });
    }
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

/**
 * Server-Timing names for the claim route's phases (lib/runs/claimTiming),
 * fixed so nothing from the request reaches the header. A phase not listed
 * here is left out.
 */
const PHASE_NAMES: Record<string, string> = {
  queue: "gate",
  "body+run": "run",
  prefetch: "prefetch",
  guard: "guard",
  strength: "strength",
  write: "write",
  drops: "drops",
};

/**
 * Adds one `Server-Timing` entry per phase, `<name>;dur=<ms>`, next to the
 * `app` entry: how long the batch waited at the claim gate, read the body
 * and run, prefetched, ran the guards, applied strength, wrote and looked
 * for treasures. Durations only, like `app`.
 */
export function appendPhaseTiming(
  res: Response,
  phases: Readonly<Record<string, number>>,
): Response {
  const parts: string[] = [];
  for (const [phase, ms] of Object.entries(phases)) {
    const name = PHASE_NAMES[phase];
    if (name && Number.isFinite(ms)) parts.push(`${name};dur=${Math.max(0, Math.round(ms))}`);
  }
  if (parts.length === 0) return res;
  try {
    res.headers.append("Server-Timing", parts.join(", "));
  } catch {
    // Immutable headers: answer without it.
  }
  return res;
}
