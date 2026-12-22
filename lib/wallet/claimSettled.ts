/**
 * Did a sponsored claim land after all? (B081)
 *
 * The relayer can mine a claim while the player's request to it dies: mobile
 * data drops, or the proxy gives up while the server still waits for the
 * receipt. Ticket #7008C187: the claim was mined (status 1, paid by the
 * relayer) and the player saw an error, with "sponsor unreachable after
 * retries" in the same minute (MINIKLAIM-37). Before showing that error the
 * client asks the server for the run's claim status for about 45 s.
 *
 * GET /api/runs/:id/sponsor-mint answers `{ unminted, mintStatus, txHash }`
 * (shape agreed with Backend): `unminted` is how many of the run's blocks are
 * still not on-chain, zero means the claim landed. Read-only, so asking again
 * is always safe, unlike POSTing the sponsor route again (each POST can send
 * a transaction). The POST answers 202 `{ pending: true, txHash }` when the
 * relayer's tx is out but not mined within a few seconds: same wait.
 */
export type ClaimStatus = {
  unminted: number;
  mintStatus: string | null;
  txHash: string | null;
};

export type SettledDeps = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
  intervalMs?: number;
};

export const SETTLE_WAIT_MS = 45_000;
const INTERVAL_MS = 3_000;

export function parseClaimStatus(body: unknown): ClaimStatus | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.unminted !== "number" || !Number.isFinite(b.unminted)) return null;
  return {
    unminted: b.unminted,
    mintStatus: typeof b.mintStatus === "string" ? b.mintStatus : null,
    txHash: typeof b.txHash === "string" ? b.txHash : null,
  };
}

/**
 * "landed" once the server reports no unminted blocks. "deferred" when the
 * claim went over today's sponsor ceiling and the backlog mints it later
 * (the same as a deferred POST answer). "unknown" when the
 * wait runs out or the server cannot answer (404: a server without the
 * status route answers 405, a run it does not know 404): the caller shows what it showed
 * before. Network errors and 5xx keep polling: the same drop that lost the
 * sponsor answer can still be going on. Other mint statuses keep polling
 * too: a sponsor_failed or sponsor_capped can be left over from an earlier
 * attempt on this run, and timing out shows the same error they would.
 */
export async function waitForClaimSettled(
  runId: string,
  chainKey: string,
  headers: Record<string, string>,
  deps: SettledDeps = {},
): Promise<{ result: "landed" | "deferred" | "unknown"; status: ClaimStatus | null; waitedMs: number }> {
  // `fetch` must be called bare: calling it as a method of another object
  // throws "Illegal invocation" in Chromium (2026-12-21, #529).
  const doFetch = deps.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? SETTLE_WAIT_MS;
  const intervalMs = deps.intervalMs ?? INTERVAL_MS;
  const start = now();
  let last: ClaimStatus | null = null;
  for (;;) {
    try {
      const res = await doFetch(
        `/api/runs/${runId}/sponsor-mint?chain=${encodeURIComponent(chainKey)}`,
        { headers, cache: "no-store" },
      );
      if (res.status === 404 || res.status === 405 || res.status === 400 || res.status === 403) {
        return { result: "unknown", status: last, waitedMs: now() - start };
      }
      if (res.ok) {
        const status = parseClaimStatus(await res.json().catch(() => null));
        if (status) {
          last = status;
          if (status.unminted === 0) {
            return { result: "landed", status, waitedMs: now() - start };
          }
          if (status.mintStatus === "sponsor_deferred") {
            return { result: "deferred", status, waitedMs: now() - start };
          }
        }
      }
    } catch {
      // Still offline: try again until the wait runs out.
    }
    if (now() - start + intervalMs > timeoutMs) {
      return { result: "unknown", status: last, waitedMs: now() - start };
    }
    await sleep(intervalMs);
  }
}

/** POST answers that leave the claim open: tx out (202) or proxy gave up. */
export function sponsorAnswerNeedsSettle(status: number): boolean {
  return status === 202 || status === 502 || status === 504;
}

export type SponsorPost =
  | { kind: "answer"; res: Response }
  | { kind: "settled"; result: "landed" | "deferred"; why: string }
  | { kind: "unsettled"; status: number };

/**
 * POST the sponsor route and, when its answer is lost or leaves the claim
 * open, wait on the claim status before the caller decides. A network error
 * that does not settle is thrown again, so the caller reports it as before.
 */
export async function postSponsorAndSettle(
  url: string,
  init: RequestInit,
  post: (url: string, init: RequestInit) => Promise<Response>,
  settle: (why: string) => Promise<"landed" | "deferred" | "unknown">,
  isOffline: (e: unknown) => boolean,
): Promise<SponsorPost> {
  let res: Response;
  try {
    res = await post(url, init);
  } catch (e) {
    if (!isOffline(e)) throw e;
    const got = await settle("offline");
    if (got === "unknown") throw e;
    return { kind: "settled", result: got, why: "offline" };
  }
  if (sponsorAnswerNeedsSettle(res.status)) {
    const why = `http_${res.status}`;
    const got = await settle(why);
    if (got === "unknown") return { kind: "unsettled", status: res.status };
    return { kind: "settled", result: got, why };
  }
  return { kind: "answer", res };
}
