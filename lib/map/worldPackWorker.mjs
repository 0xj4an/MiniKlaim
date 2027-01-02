// Packs the world list off the main thread (fix 4, 2027-01). Loaded by
// lib/map/worldPackPool.ts as a plain file, not bundled, like
// lib/onchain/blockArtWorker.mjs. It never touches the database or the
// network: it gets the world state's columns and the owners' names, and
// answers with the packed bytes of the grouped list and each thinned list.
//
// The output must be byte for byte what lib/map/worldList.ts builds on the
// main thread (same ETag): lib/map/worldPackWorker.test.ts holds the two
// together. So this follows, step for step:
// - viewOf (lib/map/worldState.ts): groups in first-slot order, and the best
//   block per finest parent (highest rank, then lowest id);
// - the "worldList:pack" step: ownersJson of the groups, then each thinned
//   resolution from the finer one (createThinner, lib/map/worldThin.ts),
//   grouped by owner, with the total block count;
// - packJsonText (lib/http/json-body.ts): UTF-8 bytes, sha1, 20 hex chars.
//
// Block ids arrive once per slot and are kept here (slots never move; a new
// state from scratch sends `reset`), so a rebuild only sends the new ids,
// the owner and parent columns (typed arrays) and the owner tables.
import { createHash } from "node:crypto";
import { parentPort } from "node:worker_threads";
import { cellToParent } from "h3-js";

/** Block id per slot, for the current epoch. */
let h3 = [];
let epoch = -1;

function byId(a, b) {
  return a.h3 < b.h3 ? -1 : a.h3 > b.h3 ? 1 : 0;
}

const utf8 = new TextEncoder();

/** Its own ArrayBuffer (not Buffer's shared pool), so it can be transferred. */
function pack(text) {
  const json = utf8.encode(text);
  return {
    etag: createHash("sha1").update(json).digest("hex").slice(0, 20),
    json,
  };
}

/** JSON.stringify({ owners: groups, ...tail }), as ownersJson writes it. */
function ownersText(groups, tail) {
  const parts = new Array(groups.length);
  for (let i = 0; i < groups.length; i++) parts[i] = JSON.stringify(groups[i]);
  const rest = Object.entries(tail)
    .map(([key, value]) => `,${JSON.stringify(key)}:${JSON.stringify(value)}`)
    .join("");
  return `{"owners":[${parts.join(",")}]${rest}}`;
}

/** createThinner(res, rank) fed `rows`, then its sorted rows. */
function thin(rows, res, rankOf) {
  const best = new Map();
  for (const row of rows) {
    let parent;
    try {
      parent = cellToParent(row.h3, res);
    } catch {
      continue;
    }
    const score = rankOf(row.owner);
    const prev = best.get(parent);
    if (prev) {
      if (score < prev.rank) continue;
      if (score === prev.rank && row.h3 >= prev.row.h3) continue;
    }
    best.set(parent, { rank: score, row: { h3: row.h3, owner: row.owner, ownerUsername: row.ownerUsername } });
  }
  return [...best.values()].map((e) => e.row).sort(byId);
}

/** groupByOwner (lib/map/worldHexes.ts). */
function groupByOwner(rows) {
  const groups = new Map();
  for (const r of rows) {
    let g = groups.get(r.owner);
    if (!g) {
      g = { owner: r.owner, ownerUsername: r.ownerUsername, h3: [] };
      groups.set(r.owner, g);
    }
    g.h3.push(r.h3);
  }
  return [...groups.values()];
}

function build({ size, owner, parent, parentCount, owners, ownerRank, names, thinRes }) {
  if (h3.length < size) throw new Error(`have ${h3.length} ids for ${size} slots`);
  const nameOf = (o) => names[o] ?? null;
  const groupOf = new Array(owners.length);
  const groups = [];
  const bestSlot = new Int32Array(parentCount).fill(-1);
  const bestRank = new Float64Array(parentCount);
  for (let slot = 0; slot < size; slot++) {
    const o = owner[slot];
    let g = groupOf[o];
    if (!g) {
      g = { owner: owners[o], ownerUsername: nameOf(o), h3: [] };
      groupOf[o] = g;
      groups.push(g);
    }
    const id = h3[slot];
    g.h3.push(id);
    const p = parent[slot];
    if (p !== 0) {
      const score = ownerRank[o];
      const b = bestSlot[p];
      if (b < 0 || score > bestRank[p] || (score === bestRank[p] && id < h3[b])) {
        bestSlot[p] = slot;
        bestRank[p] = score;
      }
    }
  }
  const ownerText = ownersText(groups, {});
  // Let the groups go before the thinned lists are built.
  groupOf.length = 0;
  const ownerIndex = new Map(owners.map((a, i) => [a, i]));
  const rankOf = (address) => ownerRank[ownerIndex.get(address)] ?? 0;
  let rows = [];
  for (let p = 1; p < bestSlot.length; p++) {
    const b = bestSlot[p];
    if (b >= 0) rows.push({ h3: h3[b], owner: owners[owner[b]], ownerUsername: null });
  }
  rows.sort(byId);
  const thinned = {};
  for (let i = 0; i < thinRes.length; i++) {
    const res = thinRes[i];
    if (i > 0) rows = thin(rows, res, rankOf);
    for (const r of rows) r.ownerUsername = nameOf(ownerIndex.get(r.owner));
    thinned[res] = pack(ownersText(groupByOwner(rows), { total: size }));
  }
  return { owners: pack(ownerText), thin: thinned, groups: groups.length };
}

parentPort.on("message", (msg) => {
  try {
    if (msg.type === "ids") {
      if (msg.epoch !== epoch) {
        epoch = msg.epoch;
        h3 = [];
      }
      if (msg.from !== h3.length) throw new Error(`ids from ${msg.from}, have ${h3.length}`);
      for (const id of msg.ids) h3.push(id);
      parentPort.postMessage({ id: msg.id, have: h3.length });
      return;
    }
    if (msg.type === "build") {
      if (msg.epoch !== epoch) throw new Error(`epoch ${msg.epoch}, have ${epoch}`);
      const started = performance.now();
      const out = build(msg);
      const buffers = [out.owners.json.buffer, ...Object.values(out.thin).map((t) => t.json.buffer)];
      parentPort.postMessage({ id: msg.id, ...out, ms: performance.now() - started }, buffers);
      return;
    }
    throw new Error(`unknown message ${msg.type}`);
  } catch (e) {
    parentPort.postMessage({ id: msg.id, error: e instanceof Error ? e.message : String(e) });
  }
});

parentPort.postMessage({ ready: true });
