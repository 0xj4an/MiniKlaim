"use client";

/**
 * Runs whose sponsored claim was left "still confirming": the relayer's tx
 * was sent (202) but not seen mined within the wait (B084). Kept in
 * localStorage per run for 10 minutes, because the in-memory claim registry
 * (claimInFlight) is gone after a reload or on another screen, and a new
 * claim of the same run in that window could make the player pay for blocks
 * the relayer is already minting. Both claim hooks read it before starting.
 *
 * Ten minutes is far longer than a Celo tx needs; after it the run is
 * claimable again, and the server's own state decides what is left.
 */

export const CONFIRMING_MARK_MS = 10 * 60_000;
const KEY = "mk.claimConfirming";

type Marks = Record<string, number>;

function read(now: number): Marks {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const live: Marks = {};
    for (const [runId, until] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof until === "number" && until > now) live[runId] = until;
    }
    return live;
  } catch {
    return {};
  }
}

function write(marks: Marks): void {
  try {
    if (Object.keys(marks).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(marks));
  } catch {
    // Storage off or full: the in-memory guard still covers this screen.
  }
}

/** Remember that this run's claim is still confirming on chain. */
export function markRunConfirming(runId: string, now = Date.now()): void {
  const marks = read(now);
  marks[runId] = now + CONFIRMING_MARK_MS;
  write(marks);
}

/** True while the run was marked confirming less than 10 minutes ago. */
export function isRunConfirming(runId: string, now = Date.now()): boolean {
  const marks = read(now);
  // Reading also drops expired entries, so the key never grows.
  write(marks);
  return runId in marks;
}

/** Forget a run, e.g. once the server shows its blocks claimed. */
export function clearRunConfirming(runId: string, now = Date.now()): void {
  const marks = read(now);
  if (!(runId in marks)) return;
  delete marks[runId];
  write(marks);
}

/**
 * Before a remembered run is answered with "confirming" again, ask the
 * server once whether its sponsored tx is really still in flight
 * (GET /api/runs/:id/sponsor-mint, `inProgress`). If the relayer's tx failed
 * or the claim already landed there is nothing to wait for: the mark is
 * cleared and the player can claim (Reviewer on #645). If the server cannot
 * be asked (offline, 5xx), the mark holds: a wrong "still confirming" costs
 * a few minutes, a second claim could cost the player a payment.
 */
export async function confirmingStillHolds(
  runId: string,
  chainKey: string,
  headers: Record<string, string>,
  // Called bare: `fetch` as a method of another object throws "Illegal
  // invocation" in Chromium (#529).
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = (input, init) =>
    fetch(input, init),
): Promise<boolean> {
  if (!isRunConfirming(runId)) return false;
  try {
    const res = await fetchImpl(
      `/api/runs/${runId}/sponsor-mint?chain=${encodeURIComponent(chainKey)}`,
      { headers, cache: "no-store" },
    );
    if (!res.ok) return true;
    const body = (await res.json().catch(() => null)) as { inProgress?: unknown } | null;
    if (body && body.inProgress === true) return true;
    if (body && body.inProgress === false) {
      clearRunConfirming(runId);
      return false;
    }
    return true;
  } catch {
    return true;
  }
}
