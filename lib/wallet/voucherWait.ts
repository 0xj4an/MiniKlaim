/**
 * Fetch a claim voucher without giving up while the server is still on it
 * (B084). On 2026-12-22 07:37:24Z claim-all/voucher took 48 s and answered
 * 200, but the phone had already given up and the claim showed an error.
 *
 * The route now answers 202 `{ status: "pending", retryAfter }` before the
 * phone's own timeout, and asking again is safe (it answers the finished
 * voucher, or 202 again). The client asks again after `retryAfter` seconds
 * (1-10, default 3), and does the same after a 502/504 or a lost answer,
 * within one budget of 45 s. Whatever is left when the budget runs out goes
 * back to the caller, which hands the claim to the sponsor as before.
 */
export const VOUCHER_WAIT_MS = 45_000;
const DEFAULT_RETRY_S = 3;

export type VoucherWaitDeps = {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  budgetMs?: number;
};

export type VoucherWait = {
  /** The last answer; a 202 or 5xx here means the budget ran out. */
  res: Response;
  tries: number;
  waitedMs: number;
};

/** Seconds to wait from a 202 body, clamped to 1-10. */
export function retryAfterMs(body: unknown): number {
  const raw =
    body && typeof body === "object" ? (body as { retryAfter?: unknown }).retryAfter : undefined;
  const s = typeof raw === "number" && Number.isFinite(raw) ? raw : DEFAULT_RETRY_S;
  return Math.min(10, Math.max(1, s)) * 1000;
}

function keepsWaiting(status: number): boolean {
  return status === 202 || status === 502 || status === 504;
}

export async function fetchVoucherPatiently(
  url: string,
  init: RequestInit,
  post: (url: string, init: RequestInit) => Promise<Response>,
  isOffline: (e: unknown) => boolean,
  deps: VoucherWaitDeps = {},
): Promise<VoucherWait> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const budget = deps.budgetMs ?? VOUCHER_WAIT_MS;
  const start = now();
  let tries = 0;
  for (;;) {
    tries += 1;
    let res: Response;
    try {
      res = await post(url, init);
    } catch (e) {
      if (!isOffline(e)) throw e;
      const wait = DEFAULT_RETRY_S * 1000;
      if (now() - start + wait > budget) throw e;
      await sleep(wait);
      continue;
    }
    if (!keepsWaiting(res.status)) return { res, tries, waitedMs: now() - start };
    const wait =
      res.status === 202
        ? retryAfterMs(await res.clone().json().catch(() => null))
        : DEFAULT_RETRY_S * 1000;
    if (now() - start + wait > budget) return { res, tries, waitedMs: now() - start };
    await sleep(wait);
  }
}
