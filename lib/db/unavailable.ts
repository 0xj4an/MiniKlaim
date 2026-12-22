// Pure: lib/sentryOptions imports this in the browser bundle as well, so no
// server-only imports here. The 503 answer is lib/http/dbUnavailable.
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

/**
 * The texts of an error and of its causes. Drizzle wraps the driver's error
 * ("Failed query: ...") and keeps the connection failure in `cause`, where
 * postgres-js puts CONNECT_TIMEOUT in `code` as well as in the message.
 */
function errorTexts(err: unknown): string[] {
  const out: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; cur != null && depth < 5; depth++) {
    if (typeof cur === "object") {
      const e = cur as { message?: unknown; code?: unknown; cause?: unknown };
      if (typeof e.message === "string") out.push(e.message);
      if (typeof e.code === "string") out.push(e.code);
      cur = e.cause;
    } else {
      out.push(String(cur));
      break;
    }
  }
  return out;
}

/** Whether this error, or one it wraps, is the database being out of reach. */
export function isDatabaseUnavailableError(err: unknown): boolean {
  return errorTexts(err).some(isDatabaseUnavailable);
}
