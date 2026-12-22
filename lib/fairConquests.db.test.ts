import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/fairConquests.db.test.ts
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const A = "0x00000000000000000000000000000000000b5501"; // the player
const A2 = "0x00000000000000000000000000000000000b5502"; // A's second wallet
const C = "0x00000000000000000000000000000000000b5503"; // runs with A
const C2 = "0x00000000000000000000000000000000000b5504"; // C's second wallet
const R = "0x00000000000000000000000000000000000b5505"; // a real rival
const ALL = [A, A2, C, C2, R];

const T0 = new Date("2030-03-04T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);

const playerIds: string[] = [];

async function clean() {
  await client!`delete from hex_losses where actor = any(${ALL}) or victim = any(${ALL})`;
  await client!`delete from runs where user_address = any(${ALL})`;
  await client!`delete from player_wallets where address = any(${ALL})`;
  if (playerIds.length) {
    await client!`delete from players where id = any(${playerIds})`;
    playerIds.length = 0;
  }
  await client!`delete from users where address = any(${ALL})`;
}

async function loss(actor: string, victim: string, h3: string, min: number, kind = "capture") {
  await client!`insert into hex_losses (victim, actor, h3_id, kind, created_at)
    values (${victim}, ${actor}, ${h3}, ${kind}, ${at(min)})`;
}

async function run(addr: string, from: number, to: number | null, lastClaim: number | null = null) {
  await client!`insert into runs (user_address, started_at, ended_at, last_claim_at)
    values (${addr}, ${at(from)}, ${to === null ? null : at(to)}, ${lastClaim === null ? null : at(lastClaim)})`;
}

async function link(addrs: string[]) {
  const [p] = await client!`insert into players default values returning id`;
  playerIds.push(p.id);
  for (const [i, a] of addrs.entries()) {
    await client!`insert into player_wallets (address, chain_id, player_id, is_primary)
      values (${a}, 42220, ${p.id}, ${i === 0})`;
  }
}

describe.skipIf(!client)("companionCaptures", () => {
  beforeEach(async () => {
    await clean();
    for (const a of ALL) await client!`insert into users (address) values (${a})`;
  });
  afterAll(async () => {
    await clean();
    await client!.end();
  });

  it("counts a capture whose victim had a run open, not one from a rival at home", async () => {
    await run(C, 0, 60);
    await loss(A, C, "h1", 30); // C running: companion
    await loss(A, R, "h2", 30); // R not running: kept
    const { companionCaptures } = await import("@/lib/fairConquests");
    expect(await companionCaptures([A])).toEqual({ logged: 2, companion: 1 });
  });

  it("treats a run that ended within 10 min as still open", async () => {
    await run(C, 0, 20);
    await run(R, 0, 5);
    await loss(A, C, "h1", 29); // 9 min after C stopped: companion
    await loss(A, R, "h2", 29); // 24 min after R stopped: kept
    const { companionCaptures } = await import("@/lib/fairConquests");
    expect(await companionCaptures([A])).toEqual({ logged: 2, companion: 1 });
  });

  it("reads a run still going by its last claim", async () => {
    await run(C, 0, null, 25);
    await loss(A, C, "h1", 30);
    const { companionCaptures } = await import("@/lib/fairConquests");
    expect(await companionCaptures([A])).toEqual({ logged: 1, companion: 1 });
  });

  it("ignores a run that starts after the capture", async () => {
    await run(C, 31, 60);
    await loss(A, C, "h1", 30);
    const { companionCaptures } = await import("@/lib/fairConquests");
    expect(await companionCaptures([A])).toEqual({ logged: 1, companion: 0 });
  });

  it("sees the victim running on another of their linked wallets", async () => {
    await link([C, C2]);
    await run(C2, 0, 60);
    await loss(A, C, "h1", 30);
    const { companionCaptures } = await import("@/lib/fairConquests");
    expect(await companionCaptures([A])).toEqual({ logged: 1, companion: 1 });
  });

  it("counts only captures, across the actor's wallets, never their own blocks", async () => {
    await run(C, 0, 60);
    await loss(A, C, "h1", 30);
    await loss(A2, C, "h2", 30);
    await loss(A, C, "h3", 30, "attack"); // attacks never add a conquest
    await loss(A, A2, "h4", 30); // moving a block between own wallets
    const { companionCaptures } = await import("@/lib/fairConquests");
    expect(await companionCaptures([A, A2])).toEqual({ logged: 2, companion: 2 });
  });

  it("scales the whole conquest count by the companion share", async () => {
    await client!`update users set conquests = 100 where address = ${A}`;
    await run(C, 0, 60);
    // 50 logged (the scaling minimum), 10 of them from the companion.
    for (let i = 0; i < 50; i++) await loss(A, i < 10 ? C : R, `h${i}`, 30);
    const { fairConquestsOf } = await import("@/lib/fairConquests");
    expect(await fairConquestsOf([A])).toBe(80);
  });

  it("only subtracts when fewer than 50 captures are logged", async () => {
    await client!`update users set conquests = 100 where address = ${A}`;
    await run(C, 0, 60);
    await loss(A, C, "h1", 30);
    await loss(A, R, "h2", 30);
    const { fairConquestsOf } = await import("@/lib/fairConquests");
    expect(await fairConquestsOf([A])).toBe(99);
  });
});
