import { processShared } from "@/lib/processShared";

/**
 * What the block art render worker is doing, for the stall and load lines
 * (lib/eventLoopStall.ts). Kept apart from the pool so those lines can read
 * it without loading the worker code. Per process.
 */
export type ArtRenderStats = {
  running: number;
  queued: number;
  renders: number;
  maxMs: number;
  busy: number;
  timeouts: number;
  crashes: number;
};

export const artRenderStats = processShared<ArtRenderStats>("artRenderStats", () => ({
  running: 0,
  queued: 0,
  renders: 0,
  maxMs: 0,
  busy: 0,
  timeouts: 0,
  crashes: 0,
}));

/** The counters since the last call; running and queued are the current values. */
export function takeArtRenderStats(): ArtRenderStats {
  const s = { ...artRenderStats };
  artRenderStats.renders = 0;
  artRenderStats.maxMs = 0;
  artRenderStats.busy = 0;
  artRenderStats.timeouts = 0;
  artRenderStats.crashes = 0;
  return s;
}
