import {
  applyHttp,
  claimPayload,
  parseQueue,
  queueStorageKey,
  takeBatch,
  type ClaimResultRow,
  type QueuedHex,
} from "./claimOutbox";
import { RUN_TOKEN_HEADER } from "@/lib/wallet/runTokens";

/**
 * Blocks a phone queued for a run that is no longer on screen: a run that
 * finished while the network was down, a run the server closed, an app that
 * was killed. They stay in localStorage until the server takes them or says
 * it never will, and this sends them.
 *
 * A queue is dropped only on a definite no: 410 (too late for that run),
 * 403 (this phone cannot prove it played the run, retrying cannot help) or
 * 409 (the run ended and the server does not take late blocks yet). Any
 * other failure keeps it for the next sweep.
 */

const PREFIX = queueStorageKey("");

/** Max batches per run in one sweep, so one huge queue cannot hold the rest. */
export const SWEEP_MAX_BATCHES = 20;

export type DropReason = "late_window_closed" | "forbidden" | "ended" | "no_token";

export type SweepDeps = {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
  token: (runId: string) => string | null;
  /** Runs whose queue a screen is sending right now: left alone. */
  skip: ReadonlySet<string>;
  fetchImpl: typeof fetch;
  now: () => number;
  onDropped: (runId: string, reason: DropReason, count: number) => void;
  onAccepted: (runId: string, count: number) => void;
};

export type SweepResult = { sent: number; dropped: number; retryLater: boolean };

/** Run ids with a stored queue, from the storage keys. */
export function storedQueueRunIds(storage: SweepDeps["storage"]): string[] {
  const ids: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key && key.startsWith(PREFIX) && key.length > PREFIX.length) {
      ids.push(key.slice(PREFIX.length));
    }
  }
  return ids;
}

function write(storage: SweepDeps["storage"], runId: string, items: QueuedHex[]) {
  const key = queueStorageKey(runId);
  if (items.length === 0) storage.removeItem(key);
  else storage.setItem(key, JSON.stringify(items));
}

export function dropReasonFor(status: number): DropReason | null {
  if (status === 410) return "late_window_closed";
  if (status === 403) return "forbidden";
  // Until the server takes late blocks for ended runs, 409 is final too.
  if (status === 409) return "ended";
  return null;
}

/** Sends every stored queue but the skipped ones, oldest key order. */
export async function sweepQueues(deps: SweepDeps): Promise<SweepResult> {
  const result: SweepResult = { sent: 0, dropped: 0, retryLater: false };
  for (const runId of storedQueueRunIds(deps.storage)) {
    if (deps.skip.has(runId)) continue;
    let items: QueuedHex[];
    try {
      items = parseQueue(deps.storage.getItem(queueStorageKey(runId)));
    } catch {
      items = [];
    }
    if (items.length === 0) {
      deps.storage.removeItem(queueStorageKey(runId));
      continue;
    }
    const token = deps.token(runId);
    if (!token) {
      deps.storage.removeItem(queueStorageKey(runId));
      deps.onDropped(runId, "no_token", items.length);
      result.dropped += items.length;
      continue;
    }
    for (let n = 0; n < SWEEP_MAX_BATCHES && items.length > 0; n += 1) {
      const { batch } = takeBatch(items);
      let res: Response;
      try {
        // Called unbound: window.fetch throws "Illegal invocation" when
        // `this` is any other object, such as deps.
        const fetchImpl = deps.fetchImpl;
        res = await fetchImpl(`/api/runs/${runId}/claim`, {
          method: "POST",
          headers: { "Content-Type": "application/json", [RUN_TOKEN_HEADER]: token },
          body: JSON.stringify(claimPayload(batch, deps.now())),
        });
      } catch {
        // No network: everything stays for the next sweep.
        result.retryLater = true;
        return result;
      }
      const reason = dropReasonFor(res.status);
      if (reason) {
        deps.storage.removeItem(queueStorageKey(runId));
        deps.onDropped(runId, reason, items.length);
        result.dropped += items.length;
        items = [];
        break;
      }
      if (!res.ok) {
        // 429 or a server error: keep it, try again later.
        result.retryLater = true;
        return result;
      }
      const data = (await res.json().catch(() => ({}))) as {
        results?: ClaimResultRow[];
      };
      const rows = Array.isArray(data.results) ? data.results : [];
      const sentIds = batch.map((item) => item.h3);
      const next = applyHttp(items, sentIds, { kind: "ok", results: rows }, 0).items;
      if (next.length === items.length) {
        // The server answered without taking any of these: do not spin.
        result.retryLater = true;
        return result;
      }
      const sent = new Set(sentIds);
      const accepted = rows.filter((r) => sent.has(r.h3) && !r.rejected).length;
      result.sent += items.length - next.length;
      items = next;
      write(deps.storage, runId, items);
      deps.onAccepted(runId, accepted);
    }
    if (items.length > 0) result.retryLater = true;
  }
  return result;
}

// Run ids a screen is sending itself (the run page owns its active run).
const owned = new Set<string>();

export function ownQueue(runId: string): void {
  owned.add(runId);
}

export function releaseQueue(runId: string): void {
  owned.delete(runId);
}

export function ownedQueues(): ReadonlySet<string> {
  return owned;
}
