import { packJsonText, type PackedJson } from "@/lib/http/json-body";
import { groupByOwner, ownersJson } from "@/lib/map/worldHexes";
import type { WorldView } from "@/lib/map/worldState";
import { createThinner, WORLD_THIN_RES, type WorldThinRes } from "@/lib/map/worldThin";

/** Finest first: each coarser list is thinned from the one before it. */
export const THIN_FINE_TO_COARSE = [...WORLD_THIN_RES].sort((a, b) => b - a);

/**
 * The pack step on the main thread: the grouped list and every thinned list
 * from a view and the owners' names. Fills the names into the view's rows.
 * lib/map/worldPackWorker.mjs does the same off the main thread, byte for
 * byte (lib/map/worldPackWorker.test.ts).
 */
export async function packView(
  view: WorldView,
  count: number,
  rank: (owner: string) => number,
  names: ReadonlyMap<string, string | null>,
): Promise<{ owners: PackedJson; thin: Record<WorldThinRes, PackedJson> }> {
  const groups = view.groups;
  for (const g of groups.values()) {
    g.ownerUsername = names.get(g.owner) ?? null;
  }
  const owners = packJsonText(await ownersJson([...groups.values()]));
  const thin = {} as Record<WorldThinRes, PackedJson>;
  let rows = view.finest;
  for (const res of THIN_FINE_TO_COARSE) {
    if (res !== THIN_FINE_TO_COARSE[0]) {
      const coarser = createThinner(res, rank);
      coarser.add(rows);
      rows = coarser.rows();
    }
    for (const r of rows) r.ownerUsername = names.get(r.owner) ?? null;
    // The header counts every captured block, not the dots drawn, so the
    // real total travels with the thinned list.
    thin[res] = packJsonText(await ownersJson(groupByOwner(rows), { total: count }));
  }
  return { owners, thin };
}
