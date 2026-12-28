import { cellToLatLng, gridDisk, latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/runs/firstCapture
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const NEW = "0x00000000000000000000000000000000000b1041";
const LINKED = "0x00000000000000000000000000000000000b1042";
const OTHER = "0x00000000000000000000000000000000000b1043";
const ALL = [NEW, LINKED, OTHER];
const START = latLngToCell(-1.2921, 36.8219, 12); // Nairobi
const T0 = Date.parse("2030-02-01T08:00:00Z");
const cells = (h3 = START) =>
  [0, 20, 40].map((s) => ({ h3, accuracyM: 40, ms: s * 1000 }));

async function cleanup() {
  await client!`delete from first_capture_grants where user_address in ${client!(ALL)}`;
  await client!`delete from hexes where owner_address in ${client!(ALL)}`;
  await client!`delete from runs where user_address in ${client!(ALL)}`;
  await client!`delete from player_wallets where address in ${client!(ALL)}`;
}

async function newRun(address: string) {
  const [r] = await client!`insert into runs (user_address, started_at, ended_at, declared_mode)
    values (${address}, ${new Date(T0)}, ${new Date(T0 + 120_000)}, 'foot')
    returning id, user_address, started_at, ended_at, hexes_claimed, declared_mode`;
  return {
    id: r.id as string,
    userAddress: address,
    startedAt: new Date(r.started_at),
    endedAt: new Date(r.ended_at),
    hexesClaimed: Number(r.hexes_claimed),
    declaredMode: r.declared_mode as string,
  };
}

describe.skipIf(!url)("grantFirstCapture (B104)", () => {
  let player = "";
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    for (const a of ALL) await client!`insert into users (address) values (${a}) on conflict do nothing`;
  });
  beforeEach(async () => {
    await cleanup();
    if (player) await client!`delete from players where id = ${player}`;
    [{ id: player }] = await client!`insert into players default values returning id`;
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${NEW}, 42220, ${player}, true), (${LINKED}, 42220, ${player}, false)`;
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      if (player) await client`delete from players where id = ${player}`;
      await client`delete from users where address in ${client(ALL)}`;
    }
    await client?.end();
  });

  it("gives the start block on a first run with no blocks", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    const run = await newRun(NEW);
    const got = await grantFirstCapture(run, cells());
    expect(got).toEqual({ granted: true, h3: START, reason: "start_hex", accuracyM: 40 });
    const [hex] = await client!`select owner_address, run_id, base_strength from hexes where h3_id = ${START}`;
    expect(hex).toMatchObject({ owner_address: NEW, run_id: run.id, base_strength: 1 });
    const [r] = await client!`select hexes_claimed from runs where id = ${run.id}`;
    expect(r.hexes_claimed).toBe(1);
  });

  it("gives the block to a brand-new wallet: no player row, no linked wallet", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    // OTHER has a users row (as any wallet that opened the app) and nothing
    // else: no player_wallets row, no earlier run (12-28: 9 such first runs).
    const run = await newRun(OTHER);
    const fixes = [
      { h3: START, accuracyM: 130, ms: 0 },
      { h3: START, accuracyM: 85, ms: 20_000 },
      { h3: START, accuracyM: 90, ms: 40_000 },
    ];
    expect(await grantFirstCapture(run, fixes)).toEqual({
      granted: true,
      h3: START,
      reason: "start_hex",
      accuracyM: 85,
    });
    const [g] = await client!`select reason, player_key from first_capture_grants where run_id = ${run.id}`;
    expect(g).toMatchObject({ reason: "start_hex:85m", player_key: OTHER });
  });

  it("takes nothing from anyone: an owned start gives the nearest free block", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    await client!`insert into hexes (h3_id, owner_address) values (${START}, ${OTHER})`;
    const got = await grantFirstCapture(await newRun(NEW), cells());
    expect(got).toMatchObject({ granted: true, reason: "nearest_free" });
    expect(gridDisk(START, 1)).toContain((got as { h3: string }).h3);
    const [owner] = await client!`select owner_address from hexes where h3_id = ${START}`;
    expect(owner.owner_address).toBe(OTHER);
  });

  it("is once per player: a linked wallet's earlier run counts", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    await newRun(LINKED);
    // Not a first run: no firstCapture at all, so the phone sends no event.
    expect(await grantFirstCapture(await newRun(NEW), cells())).toBeNull();
  });

  it("gives no second block near one granted in the last 7 days", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    const near = gridDisk(START, 1).find((h) => h !== START)!;
    await client!`insert into first_capture_grants (run_id, user_address, player_key, h3_id, reason)
      values (gen_random_uuid(), ${OTHER}, ${OTHER}, ${near}, 'start_hex')`;
    expect(await grantFirstCapture(await newRun(NEW), cells())).toEqual({
      granted: false,
      reason: "hex_recent",
    });
  });

  it("gives one grant when two runs of the player finish at the same moment", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    // Both runs are open when the other one checks, so both pass "first run".
    const a = await newRun(NEW);
    const b = await newRun(LINKED);
    await client!`update runs set ended_at = null where id in (${a.id}, ${b.id})`;
    const [x, y] = await Promise.all([
      grantFirstCapture(a, cells()),
      grantFirstCapture(b, cells(gridDisk(START, 2).at(-1)!)),
    ]);
    expect([x, y].filter((g) => g?.granted)).toHaveLength(1);
    const [n] = await client!`select count(*)::int as n from first_capture_grants where player_key = ${NEW}`;
    expect(n.n).toBe(1);
  });

  it("does nothing for a run that captured blocks, and skips a flagged run", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    const run = await newRun(NEW);
    expect(await grantFirstCapture({ ...run, hexesClaimed: 2 }, cells())).toBeNull();
    await client!`update runs set foot_too_fast = true where id = ${run.id}`;
    expect(await grantFirstCapture(run, cells())).toEqual({ granted: false, reason: "fair_play" });
  });

  it("grants on a phone whose clock is hours off", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    // Server times are years away from any phone clock here; the cells only
    // say how long after the phone's own start each fix came.
    const run = await newRun(NEW);
    const skewed = [
      { h3: START, accuracyM: 40, ms: 100_000 },
      { h3: START, accuracyM: 40, ms: 125_000 }, // 5 s past the run's 2 min, inside the slack
      { h3: START, accuracyM: 40, ms: 60_000 }, // out of order: sorted by ms
    ];
    expect(await grantFirstCapture(run, skewed)).toEqual({ granted: true, h3: START, reason: "start_hex", accuracyM: 40 });
  });

  it("grants when weak fixes jump further than 100 m", async () => {
    const { grantFirstCapture } = await import("./firstCapture");
    const [lat, lng] = cellToLatLng(START);
    const near = latLngToCell(lat + 0.00245, lng, 12); // about 270 m north
    const weak = [
      { h3: START, accuracyM: 150, ms: 0 },
      { h3: near, accuracyM: 150, ms: 1_000 },
      { h3: START, accuracyM: 150, ms: 2_000 },
      { h3: START, accuracyM: 40, ms: 40_000 },
    ];
    expect(await grantFirstCapture(await newRun(NEW), weak)).toEqual({
      granted: true,
      h3: START,
      reason: "start_hex",
      accuracyM: 40,
    });
  });
});
