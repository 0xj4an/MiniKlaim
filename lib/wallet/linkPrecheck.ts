/**
 * What the link precheck says about a code before the wallet is asked for
 * the verification tx.
 *
 * Until this existed the code was only checked by /api/link/redeem, after the
 * player had paid the network fee: 54 of 85 redeems in 7 days paid and then
 * got 409 (29) or 404 (25). The check runs first now, so an unknown, expired
 * or own code stops before the wallet prompt.
 *
 * Only a definite answer blocks the tx. A network error, a 5xx, the rate
 * limit or no answer within PRECHECK_TIMEOUT_MS fall open to the tx: redeem
 * still validates everything against the proven tx sender, and an outage or a
 * hung check must not leave the player on "sending".
 */
export const PRECHECK_TIMEOUT_MS = 5000;

export type LinkPrecheck =
  | { kind: "ok" }
  | { kind: "blocked"; error: "code" | "same"; status: number }
  | { kind: "skipped"; status?: number };

export function linkPrecheckFor(status: number): LinkPrecheck {
  if (status >= 200 && status < 300) return { kind: "ok" };
  if (status === 404) return { kind: "blocked", error: "code", status };
  if (status === 409) return { kind: "blocked", error: "same", status };
  // 400 is a code or address the server cannot read. The code was trimmed
  // and is non-empty and the address comes from the wallet, so this is not
  // the player's code being wrong: let redeem decide.
  return { kind: "skipped", status };
}

export async function precheckLinkCode(
  chainKey: string,
  code: string,
  address: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = PRECHECK_TIMEOUT_MS,
): Promise<LinkPrecheck> {
  try {
    const res = await fetchImpl(`/api/link/check?chain=${chainKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, address }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return linkPrecheckFor(res.status);
  } catch {
    return { kind: "skipped" };
  }
}
