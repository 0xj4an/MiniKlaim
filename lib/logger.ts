type Level = "debug" | "info" | "warn" | "error";
type LogFn = (msg: string, data?: unknown) => void;

const LEVELS: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Lowest level that gets through, from `LOG_LEVEL` when it names one.
 *
 * The default stays as it was: warn in production, debug everywhere else.
 * The override exists for the scheduled maintenance jobs, which run with
 * NODE_ENV=production and report only through `log.info`: so they ran
 * completely silently, and a job you cannot verify from its logs is a job
 * you cannot trust (found 29 Oct 2026, when `settle-backlog` exited 0 and
 * said nothing at all).
 */
export function resolveMinLevel(
  logLevel: string | undefined,
  nodeEnv: string | undefined,
): number {
  const named = (logLevel ?? "").trim().toLowerCase();
  // hasOwn, not `in`: `in` walks the prototype, so LOG_LEVEL=constructor
  // would set the threshold to a function and compare NaN forever after.
  if (Object.hasOwn(LEVELS, named)) return LEVELS[named as Level];
  return nodeEnv === "production" ? LEVELS.warn : LEVELS.debug;
}

const minLevel = resolveMinLevel(process.env.LOG_LEVEL, process.env.NODE_ENV);

export type Logger = Record<Level, LogFn>;

const noop: LogFn = () => {};

/** An EVM address: 0x and exactly 40 hex digits (a 64-digit tx hash does not match). */
const WALLET = /(?<![0-9a-fA-F])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g;
export const WALLET_MARK = "[wallet]";

/**
 * Copy of a log argument with every EVM address replaced by [wallet], in
 * strings, nested objects, arrays and Error messages. Contract addresses go
 * too: a log line never needs one that the code does not already know.
 * Depth-capped so a cyclic or huge object cannot hang a log call.
 */
export function redactWallets(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.replace(WALLET, WALLET_MARK);
  if (value === null || typeof value !== "object" || depth > 6) return value;
  if (value instanceof Error) {
    // Keep what we debug with: cause and the error's own fields (postgres
    // code/detail, viem shortMessage/details), each redacted too.
    const out: Record<string, unknown> = {
      name: value.name,
      message: redactWallets(value.message, depth + 1),
    };
    if (value.stack) out.stack = redactWallets(value.stack, depth + 1);
    for (const [k, v] of Object.entries(value))
      out[k] = redactWallets(v, depth + 1);
    if (value.cause !== undefined)
      out.cause = redactWallets(value.cause, depth + 1);
    return out;
  }
  if (Array.isArray(value))
    return value.map((v) => redactWallets(v, depth + 1));
  if (value instanceof Date) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value))
    out[k] = redactWallets(v, depth + 1);
  return out;
}

/**
 * Builds a namespaced logger. Each method is `console.<level>.bind(console, tag)`
 * so DevTools shows the original callsite (e.g. `minipay.ts:25`) instead of the
 * wrapper file. Disabled levels resolve to a noop with no per-call overhead.
 */
export function createLogger(namespace: string): Logger {
  const tag = `[${namespace}]`;
  const onServer = typeof window === "undefined";
  const make = (level: Level): LogFn => {
    if (LEVELS[level] < minLevel) return noop;
    const target =
      level === "warn"
        ? console.warn
        : level === "error"
          ? console.error
          : console.log;
    // On the server every line goes through redactWallets: container logs
    // and Sentry must never hold a player's wallet, also when it hides in an
    // error message (viem puts "from: 0x..." in its errors). In the browser
    // the bind keeps DevTools pointing at the real callsite.
    if (onServer) {
      return (msg: string, data?: unknown) =>
        data === undefined
          ? target(tag, redactWallets(msg))
          : target(tag, redactWallets(msg), redactWallets(data));
    }
    return target.bind(console, tag) as LogFn;
  };
  return {
    debug: make("debug"),
    info: make("info"),
    warn: make("warn"),
    error: make("error"),
  };
}
