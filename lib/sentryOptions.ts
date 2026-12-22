import type { Breadcrumb, ErrorEvent, NodeOptions } from "@sentry/nextjs";
import { clientWalletHost } from "@/lib/client/walletHost";
import { currentDeviceTags } from "@/lib/client/deviceTags";
import { headSnapshot } from "@/lib/client/headWatch";
import {
  isBrowserNoise,
  isWalletBridgeRejection,
} from "@/lib/errors/browserNoise";
import { isWebglFailure } from "@/lib/map/isWebglFailure";
import { isOwnUrl, scrubRecord, scrubText, scrubUrl } from "@/lib/scrubUrl";


/**
 * Request headers that prove or identify a phone: the owner key
 * (lib/ownerKeyRules.ts) and the crew install id (lib/installId.ts). Never
 * sent to Sentry, in any case of the name.
 */
const SECRET_HEADERS = new Set(["x-owner-key", "x-install-id"]);

/** A copy of the headers without SECRET_HEADERS. */
export function withoutSecretHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return headers;
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !SECRET_HEADERS.has(name.toLowerCase())),
  );
}

/** The part of Sentry's sampling context used here. */
type TraceContext = {
  parentSampled?: boolean;
  normalizedRequest?: { url?: string };
};

type SentryInitOptions = {
  dsn: string | undefined;
  enabled: boolean;
  environment: string | undefined;
  release: string | undefined;
  tracesSampler: (context: TraceContext) => number;
  sendDefaultPii: false;
  ignoreErrors: string[];
  beforeSend: (event: ErrorEvent) => ErrorEvent | null;
  beforeBreadcrumb: (crumb: Breadcrumb) => Breadcrumb;
  beforeSendSpan: NonNullable<NodeOptions["beforeSendSpan"]>;
};

/**
 * Server requests that get a trace. Measured on 21 Dec 2026: tracing costs
 * about 0.5 ms of CPU per request and a traced one sends about 14 spans, so
 * the rate is set by the monthly span quota, not by the server.
 */
const TRACE_RATE = 0.05;
/** Asked by machines every few seconds, or only passed on to another service. */
const UNTRACED = /^\/(?:api\/(?:ready|health|metrics)|ingest|monitoring|_next)(?:[/?]|$)/;

/**
 * Tracing is taken out of the client bundle (the Turbopack rule in
 * next.config.ts, for bundle size), so a rate there is a number that does
 * nothing. Saying 0 keeps the config honest about what actually runs.
 */
export function traceRate({ parentSampled, normalizedRequest }: TraceContext): number {
  if (typeof window !== "undefined") return 0;
  // The span's name is only "GET" when this is asked; the path is in the URL.
  const path = (normalizedRequest?.url ?? "").replace(/^https?:\/\/[^/]+/, "");
  if (UNTRACED.test(path)) return 0;
  // Next opens a second span for some requests: both or neither.
  if (parentSampled !== undefined) return parentSampled ? 1 : 0;
  return process.env.NODE_ENV === "production" ? TRACE_RATE : 1.0;
}

export function sentryInitOptions(): SentryInitOptions {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  return {
    dsn,
    enabled: Boolean(dsn),
    environment: process.env.NODE_ENV,
    // Which build an error came from. Nothing set this after the move off
    // Railway, so every event since carried no release: "regressed" meant
    // nothing, and telling a fixed issue from a live one meant comparing
    // commit timestamps by hand (31 Oct, MINIKLAIM-Q). Empty string on a
    // local build, which Sentry should read as absent, not as "".
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE || undefined,
    tracesSampler: traceRate,
    sendDefaultPii: false,
    ignoreErrors: [
      "Connection closed",
      "Script error.",
      "Java bridge method invocation error",
    ],
    // Requests are remembered as breadcrumbs with their URL, and ours say
    // where the player is.
    beforeBreadcrumb(crumb) {
      return {
        ...crumb,
        ...(crumb.message ? { message: scrubText(crumb.message) } : {}),
        // The raw console arguments repeat the message, unscrubbed.
        ...(crumb.data
          ? { data: scrubRecord({ ...crumb.data, arguments: undefined }) }
          : {}),
      };
    },
    // The span's name already says the route (/api/users/[address]/stats). Our
    // own full URLs would only add whose page it was.
    beforeSendSpan(span) {
      const attributes = scrubRecord(span.attributes ?? {});
      for (const key of ["http.target", "http.url", "url.full", "url.path"]) {
        if (typeof attributes[key] === "string" && isOwnUrl(attributes[key])) {
          delete attributes[key];
        }
      }
      return { ...span, name: scrubText(span.name), attributes };
    },
    beforeSend(event) {
      if (event.request) {
        event.request = {
          ...event.request,
          ...(event.request.url ? { url: scrubUrl(event.request.url) } : {}),
          ...(event.request.headers
            ? { headers: withoutSecretHeaders(event.request.headers) }
            : {}),
          query_string: undefined,
        };
      }
      const parts = [
        event.message ?? "",
        ...(event.exception?.values ?? []).map((v) => v.value ?? ""),
      ];
      if (parts.some((part) => isBrowserNoise(part))) return null;
      // Every frame in PostHog's proxied scripts: a third-party script that
      // arrived truncated (MINIKLAIM-Y). Nothing of ours ran.
      if (onlyThirdPartyFrames(event)) return null;
      if (typeof window !== "undefined") {
        event.tags = {
          ...currentDeviceTags(),
          ...event.tags,
          wallet_host: clientWalletHost(),
          pathname: window.location.pathname,
        };
        // MiniPay's iOS bridge rejects a postMessage during wagmi's
        // reconnect. Only native frames, nothing in our code to change, and
        // no effect on the session (MINIKLAIM-H). Counted in PostHog instead.
        if (parts.some((part) => isWalletBridgeRejection(part))) {
          void import("@/lib/analytics").then(({ track }) =>
            track("wallet_bridge_rejected", {}),
          ).catch(() => {});
          return null;
        }
        // The device cannot draw the map (MINIKLAIM-W). The page shows a
        // notice and PostHog counts it; Sentry would only repeat it per frame.
        // A WebGL failure that crashed the page into the error boundary is a
        // bug of ours (no notice, no fallback), so that one is kept.
        if (
          event.tags?.boundary !== "app" &&
          parts.some((part) => isWebglFailure(part))
        ) {
          return null;
        }
        // MINIKLAIM-T: a hoisted <head> tag was removed by someone else.
        // Ship what <head> looks like now; head.removed crumbs show who.
        if (parts.some((part) => part.includes("reading 'removeChild'"))) {
          try {
            event.contexts = { ...event.contexts, head: headSnapshot(document) };
          } catch {
            // Diagnostics only.
          }
        }
      }
      // The database went away (a restart on 25 Nov 2026: 74 s). Every
      // route that touched it failed in its own words, and each became its
      // own issue with its own email: twenty for one event. One issue, as a
      // warning; the outage itself is Prometheus's to announce.
      if (parts.some((part) => isDatabaseUnavailable(part))) {
        event.level = "warning";
        event.tags = { ...event.tags, outage: "database" };
        event.fingerprint = ["database-unavailable"];
        return event;
      }
      // A wallet extension threw inside its own injected script (MetaMask's
      // "Failed to connect", "extension not found": MINIKLAIM-13). Kept, so
      // a real wallet problem stays visible, but as a warning grouped into one
      // issue per extension and message instead of a new issue each time.
      const ext = extensionSource(event);
      if (ext) {
        event.level = "warning";
        event.tags = { ...event.tags, source: "wallet-extension", extension: ext };
        event.fingerprint = ["wallet-extension", ext, normalise(parts[1] ?? parts[0] ?? "")];
      }
      return event;
    },
  };
}

const DATABASE_GONE = [
  "getaddrinfo ENOTFOUND postgres",
  "terminating connection due to administrator command",
  "the database system is starting up",
  "the database system is shutting down",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECT_TIMEOUT",
];

/** A failure of the connection to Postgres, not of a query. */
export function isDatabaseUnavailable(message: string): boolean {
  if (DATABASE_GONE.some((needle) => message.includes(needle))) return true;
  // Refused connections are also how an RPC node fails; only the database's.
  return message.includes("ECONNREFUSED") && /5432|postgres/i.test(message);
}

const THIRD_PARTY = ["/ingest/static/"];

export function onlyThirdPartyFrames(event: ErrorEvent): boolean {
  const frames = (event.exception?.values ?? []).flatMap(
    (v) => v.stacktrace?.frames ?? [],
  );
  if (frames.length === 0) return false;
  return frames.every((f) =>
    THIRD_PARTY.some((p) => (f.abs_path ?? f.filename ?? "").includes(p)),
  );
}

const EXTENSION_FRAME = /(chrome|moz|safari-web)-extension:\/\/|\/scripts\/inpage\.js|\/inpage\.js|contentscript/i;

/** The extension that threw, when every frame of the error is its own code. */
export function extensionSource(event: ErrorEvent): string | null {
  const frames = (event.exception?.values ?? []).flatMap((v) => v.stacktrace?.frames ?? []);
  if (frames.length === 0) return null;
  const paths = frames.map((f) => f.abs_path ?? f.filename ?? "");
  if (!paths.every((p) => EXTENSION_FRAME.test(p))) return null;
  const text = (event.exception?.values ?? []).map((v) => v.value ?? "").join(" ");
  if (/metamask/i.test(text) || paths.some((p) => /inpage\.js/.test(p))) return "metamask";
  return "unknown";
}

function normalise(message: string): string {
  return message.replace(/0x[0-9a-f]{6,}/gi, "0x…").replace(/\d+/g, "#").slice(0, 80);
}
