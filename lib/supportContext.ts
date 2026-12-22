/**
 * What a support ticket carries about the app itself, so a report can be
 * matched to its PostHog session, its Sentry error and its run. Shared by the
 * form, which fills it, and the route, which does not trust it: every field
 * has one accepted shape and anything else is dropped. That also keeps out
 * URLs with a query, where our map requests carry the player's position.
 */
export type ApiError = {
  /** Route template, never the real path. */
  route: string;
  /** 0 when no answer came back. */
  status: number;
  secondsAgo: number;
};

export type SupportContext = {
  /** Screens as route templates, the current one last. */
  screens: string[];
  walletHost: string | null;
  posthogSession: string | null;
  posthogId: string | null;
  sentryEvent: string | null;
  lastRun: string | null;
  apiErrors: ApiError[];
};

export const MAX_SCREENS = 3;
export const MAX_API_ERRORS = 5;
/** Far above a full context; a longer field is not ours. */
const MAX_JSON_CHARS = 2_000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ROUTE = /^(\/([a-z][a-z-]*|\[[a-z]+\])){1,6}$/;
const SCREEN = /^(\/|other|(\/([a-z][a-z-]*|\[[a-z]+\])){1,4})$/;

export function isRunId(value: string): boolean {
  return UUID.test(value);
}

function match(value: unknown, shape: RegExp): string | null {
  return typeof value === "string" && value.length <= 80 && shape.test(value) ? value : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function count(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : null;
}

/** The context the form posted, or null when there is none. Never throws. */
export function parseSupportContext(raw: unknown): SupportContext | null {
  if (typeof raw !== "string" || raw.length > MAX_JSON_CHARS) return null;
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    data = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const apiErrors: ApiError[] = [];
  for (const item of list(data.apiErrors).slice(-MAX_API_ERRORS)) {
    const e = (item ?? {}) as Record<string, unknown>;
    const route = match(e.route, ROUTE);
    const status = count(e.status, 599);
    const secondsAgo = count(e.secondsAgo, 31_536_000);
    if (route && status !== null && secondsAgo !== null) {
      apiErrors.push({ route, status, secondsAgo });
    }
  }
  return {
    screens: list(data.screens)
      .slice(-MAX_SCREENS)
      .map((s) => match(s, SCREEN))
      .filter((s) => s !== null),
    walletHost: match(data.walletHost, /^[a-z]{1,12}$/),
    posthogSession: match(data.posthogSession, UUID),
    // A wallet once the player is known, a random id before that.
    posthogId: match(data.posthogId, /^(0x[0-9a-f]{40}|[0-9a-f-]{32,40})$/i),
    sentryEvent: match(data.sentryEvent, /^[0-9a-f]{32}$/i),
    lastRun: match(data.lastRun, UUID),
    apiErrors,
  };
}

function ago(seconds: number): string {
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3_600)} h ago`;
}

/** The context as lines of the ticket email. */
export function supportContextLines(context: SupportContext): string[] {
  return [
    `Screens: ${context.screens.join(" > ") || "unknown"}`,
    `Opened in: ${context.walletHost ?? "unknown"}`,
    `Last run: ${context.lastRun ?? "none this visit"}`,
    `PostHog session: ${context.posthogSession ?? "none"}`,
    `PostHog person: ${context.posthogId ?? "none"}`,
    `Sentry event: ${context.sentryEvent ?? "none"}`,
    ...(context.apiErrors.length === 0
      ? ["API errors: none this visit"]
      : [
          "API errors, latest last:",
          ...context.apiErrors.map(
            (e) => `  ${e.status || "no answer"} ${e.route} (${ago(e.secondsAgo)})`,
          ),
        ]),
  ];
}
