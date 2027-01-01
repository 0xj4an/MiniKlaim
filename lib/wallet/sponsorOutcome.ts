/**
 * How the client reads a sponsor-mint refusal.
 *
 * 402 (the player can pay their own fee) and 429 (this wallet used today's
 * sponsored allowance) are the server deciding, not a fault. 403 means this
 * client does not hold the run token: the run was played in another browser,
 * or local storage was cleared, so the relayer will not pay for it. None of
 * the three is actionable from an error report: the player is told the claim
 * did not go through and the retry cron picks the run up later: so all three
 * are tracked and none is raised to Sentry.
 *
 * `useClaimRun` already treated 403 as a refusal while `useClaimAll` reported
 * it as a failed mint, which is why one lost run token paged as a regression
 * (MINIKLAIM-N, 27 Oct). Both paths now share this.
 */
export type SponsorRefusal = "refused" | "failed";

export function sponsorRefusalFor(status: number): SponsorRefusal | null {
  if (status === 402) return "refused";
  if (status === 429 || status === 403) return "failed";
  return null;
}

/**
 * The claim is asked of the relayer first, so a refusal is not the end of the
 * attempt: the player can still pay for their own run, which is what happened
 * on every claim before 4 Nov 2026.
 *
 * 402 is the relayer declining because the player can pay (it only says this
 * when its own balance is below the floor). 429 is this wallet's sponsored
 * allowance for the day, 200 blocks, which 11.7% of playing days exceed. 503
 * is the relayer itself failing. In all three the player paying is a better
 * outcome than telling them the run did not claim, so all three hand over.
 *
 * 403 is not here: it means this browser does not hold the run token, and the
 * voucher the player's own tx needs is gated on the same token, so there is
 * nothing to hand over to.
 */
export function sponsorWantsPlayerToPay(status: number): boolean {
  return status === 402 || status === 429 || status === 503;
}

/**
 * Whether a 200 from the run sponsor-mint is a deferred claim (B021/B071):
 * over today's sponsor ceiling the server answers ok with `deferred: true`
 * and the backlog mints the run later, oldest first. Never a failure, never a
 * retry, never the player's bill.
 */
export function sponsorDeferred(body: unknown): boolean {
  return (
    !!body &&
    typeof body === "object" &&
    (body as { deferred?: unknown }).deferred === true
  );
}

/**
 * Whether a deferred sponsor-mint answer is a Trust and Safety hold (B073):
 * the server answers `deferred: true, held: true` and mints nothing. Unlike
 * a day-ceiling deferral it says nothing about the player's other runs, so
 * the client neither shows the "today's free records are used" note nor
 * stops offering them. The player sees no hold-specific copy.
 */
export function sponsorHeld(body: unknown): boolean {
  return sponsorDeferred(body) && (body as { held?: unknown }).held === true;
}

/**
 * Why a sponsored badge mint was refused, for the prompt's copy and for
 * `badge_claim_failed`. `budget_cap` is the day's shared badge budget (every
 * player), `daily_cap` this wallet's own allowance. A 429 without a reason
 * (older server) still reads as the player's own cap.
 */
export function badgeRefusalWhy(
  status: number,
  reason: string | undefined,
): "budget_cap" | "daily_cap" | `sponsor_${number}` {
  if (reason === "budget_cap") return "budget_cap";
  if (status === 429 || reason === "daily_cap") return "daily_cap";
  return `sponsor_${status}`;
}
