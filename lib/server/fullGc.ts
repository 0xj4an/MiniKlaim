import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

let collect: (() => void) | null | undefined;

/**
 * Run a full garbage collection now and return how long it took, or null
 * when the runtime will not hand one over.
 *
 * The boot read of the world map leaves a few hundred MB of garbage (every
 * row the driver handed over). Left alone, the collector got to it a minute
 * after the container went live: a 6 s freeze with 2.3 s of GC, on a
 * container already taking players (28 Dec 2026, deploys 878 and 882).
 * Collected here, before /api/ready says yes, the same pause lands while
 * no player is routed to the container.
 *
 * `--expose-gc` set at run time, then the `gc` function picked up from a
 * fresh context: the flag is not on the command line in production.
 */
export function fullGc(): number | null {
  if (collect === undefined) {
    try {
      setFlagsFromString("--expose-gc");
      collect = runInNewContext("gc") as () => void;
    } catch {
      collect = null;
    }
    if (typeof collect !== "function") collect = null;
  }
  if (!collect) return null;
  const started = performance.now();
  collect();
  return performance.now() - started;
}
