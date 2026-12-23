/**
 * Run async tasks with at most `max` of them in flight, keeping the results in
 * order (like Promise.all over the thunks). The badge and profile stats each
 * fan out to a dozen queries; started all at once they took most of the
 * app's pool of 10 connections for one player, and two or three players
 * together queued everyone else (B090c). Capped, one build holds at most
 * `max` connections.
 */
export async function inBatches<T extends readonly (() => Promise<unknown>)[]>(
  max: number,
  tasks: T,
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const out = new Array<unknown>(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(max, tasks.length) }, worker));
  return out as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

/** How many stats queries one player's build runs at once. */
export const STATS_PARALLEL = 4;
