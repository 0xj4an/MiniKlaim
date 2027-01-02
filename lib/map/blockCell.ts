import { getResolution, isValidCell } from "h3-js";
import { HEX_RESOLUTION } from "@/lib/map/config";

/**
 * Whether a value from a request is a block id the game can write: a valid
 * H3 cell at the block resolution (12). Every capture in the app is made at
 * HEX_RESOLUTION, so anything else was not made by the app.
 *
 * The claim route used to check only that the id was a non-empty string.
 * Two res-9 cells (each about 340 times a block's area) were captured that
 * way on 2026-12-14, and the badge stats and the world map then counted
 * them as blocks. Every route that takes a cell from a phone checks it here.
 */
export function isBlockCell(h3: unknown): h3 is string {
  if (typeof h3 !== "string" || h3.length === 0 || h3.length > 16) return false;
  try {
    return isValidCell(h3) && getResolution(h3) === HEX_RESOLUTION;
  } catch {
    return false;
  }
}
