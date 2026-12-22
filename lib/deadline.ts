/** What withDeadline answers when the work did not finish in time. */
export const TIMED_OUT = Symbol("timed-out");

/**
 * The work's value, or TIMED_OUT once `ms` pass first. The work is not
 * cancelled: it keeps going, and its result or error is dropped here. Its
 * rejection is handled, so a late failure is never unhandled.
 */
export async function withDeadline<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  work.catch(() => {});
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A positive whole number of ms from the environment, or the fallback. */
export function msFromEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
