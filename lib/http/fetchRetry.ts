/** Asks made for one read: the first plus two more after a 503. */
export const RETRY_503_TRIES = 3;
const DEFAULT_WAIT_S = 3;
const MIN_WAIT_S = 1;
const MAX_WAIT_S = 10;

/** How long to wait before asking again, from the server's Retry-After. */
export function retryWaitMs(retryAfter: string | null): number {
  const asked = retryAfter === null ? NaN : Number(retryAfter.trim());
  const s = Number.isFinite(asked) && asked > 0 ? Math.ceil(asked) : DEFAULT_WAIT_S;
  return Math.min(MAX_WAIT_S, Math.max(MIN_WAIT_S, s)) * 1000;
}

/**
 * fetch, asking again after a 503 (B087). The server answers 503 when its
 * database is out of reach for a moment; that is "try again", not "nothing
 * here". Returns the last response, whatever its status, so the caller
 * still decides what a failure means. Network errors are the caller's too.
 */
export async function fetchRetrying503(
  url: string,
  deps: {
    /** Passed to every ask, e.g. `{ cache: "no-store" }`. */
    init?: RequestInit;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    cancelled?: () => boolean;
    tries?: number;
  } = {},
): Promise<Response> {
  const doFetch = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const tries = deps.tries ?? RETRY_503_TRIES;
  let res = await doFetch(url, deps.init);
  for (let i = 1; res.status === 503 && i < tries && !deps.cancelled?.(); i++) {
    await sleep(retryWaitMs(res.headers.get("retry-after")));
    if (deps.cancelled?.()) break;
    res = await doFetch(url, deps.init);
  }
  return res;
}
