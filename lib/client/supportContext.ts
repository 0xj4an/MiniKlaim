import * as Sentry from "@sentry/nextjs";
import { analyticsId, analyticsSession } from "@/lib/analytics";
import { clientWalletHost } from "@/lib/client/walletHost";
import {
  isRunId,
  MAX_API_ERRORS,
  MAX_SCREENS,
  type SupportContext,
} from "@/lib/supportContext";

/**
 * The last screens, failed requests and run of this visit, kept in memory for
 * the support form and sent nowhere unless the player sends a ticket. Filled
 * by lib/client/uiTelemetry, which already watches both.
 */
const screens: string[] = [];
const errors: Array<{ route: string; status: number; at: number }> = [];
let lastRun: string | null = null;

/** Requests only made for the player's own run; `summary` opens anyone's. */
const OWN_RUN =
  /^\/api\/runs\/([^/?]+)\/(claim|finish|voucher|claimed|declined|offered|sponsor-mint|claim-all)\b/;

export function noteScreen(screen: string): void {
  if (screens.at(-1) === screen) return;
  screens.push(screen);
  if (screens.length > MAX_SCREENS) screens.shift();
}

/** `status` is null when the browser does not tell it. */
export function noteRequest(path: string, route: string, status: number | null, at: number): void {
  const run = OWN_RUN.exec(path)?.[1];
  if (run && isRunId(run)) lastRun = run;
  if (status === null || (status > 0 && status < 400)) return;
  errors.push({ route, status, at });
  if (errors.length > MAX_API_ERRORS) errors.shift();
}

export function readSupportContext(now = performance.now()): SupportContext {
  return {
    screens: [...screens],
    walletHost: clientWalletHost(),
    posthogSession: analyticsSession()?.id ?? null,
    posthogId: analyticsId(),
    sentryEvent: Sentry.lastEventId() ?? null,
    lastRun,
    apiErrors: errors.map(({ route, status, at }) => ({
      route,
      status,
      secondsAgo: Math.max(0, Math.round((now - at) / 1_000)),
    })),
  };
}
