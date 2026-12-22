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
