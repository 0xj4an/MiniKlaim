import { FIRST_CAPTURE, type StartCell } from "@/lib/runs/firstCaptureRules";

/**
 * B104, the phone's half: while a first run is on, every fix's block,
 * accuracy and time (weak fixes too), so a first run that captured nothing
 * can still prove where the player stood. Kept in memory for the run only
 * and sent once with /finish; the server keeps none of it.
 */

/** At most one sample this often: plenty for a 30 s span, little memory. */
export const SAMPLE_EVERY_MS = 2_000;
/** Buffer cap; past it every other sample is dropped, so the span survives. */
export const BUFFER_MAX = 200;

export function addSample(buf: StartCell[], cell: StartCell): StartCell[] {
  const last = buf[buf.length - 1];
  if (last && cell.t - last.t < SAMPLE_EVERY_MS) return buf;
  const next = [...buf, cell];
  return next.length > BUFFER_MAX ? next.filter((_, i) => i % 2 === 0 || i === next.length - 1) : next;
}

/**
 * Up to FIRST_CAPTURE.maxCells samples for /finish: the first and the last
 * (the time span), the earliest good fix (the block the server grants), and
 * the rest spread evenly, in time order.
 */
export function pickStartCells(buf: readonly StartCell[], max: number = FIRST_CAPTURE.maxCells): StartCell[] {
  if (buf.length <= max) return [...buf];
  const keep = new Set<number>([0, buf.length - 1]);
  const good = buf.findIndex((c) => c.accuracyM <= FIRST_CAPTURE.goodAccuracyM);
  if (good >= 0) keep.add(good);
  const slots = max - keep.size;
  for (let k = 1; keep.size < max && k <= slots + keep.size; k++) {
    keep.add(Math.round((k * (buf.length - 1)) / (slots + 1)));
  }
  for (let i = 0; keep.size < max && i < buf.length; i++) keep.add(i);
  return [...keep].sort((a, b) => a - b).slice(0, max).map((i) => buf[i]);
}
