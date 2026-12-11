import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { challengeEntries, challenges } from "@/lib/db/schema";
import { enteredAnyOther } from "@/lib/challenges/server";

// TEST_DATABASE_URL=postgresql://... npx vitest run lib/challenges/enteredBefore
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const OLD = "test-before-old";
const NOW = "test-before-now";
const PAST_PAYER = "0x00000000000000000000000000000000000000b1";
const LINKED = "0x00000000000000000000000000000000000000b2";
const ONLY_NOW = "0x00000000000000000000000000000000000000b3";
const NEVER = "0x00000000000000000000000000000000000000b4";
const T0 = new Date("2026-11-09T00:00:00Z");

function week(id: string, start: Date) {
  return {
    id,
    titleEn: id,
    titleEs: id,
    badgeIds: [1],
    token: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
    entryAmount: "1000000",
    seedAmount: "0",
    winners: 1,
    opensAt: start,
    entryClosesAt: new Date(start.getTime() + 3 * 86_400_000),
    closesAt: new Date(start.getTime() + 7 * 86_400_000),
    drawBlock: 1,
  };
}

function entry(challengeId: string, player: string, n: number) {
  return {
    challengeId,
    player,
    txHash: `0x${n.toString(16).padStart(64, "0")}`,
    amount: "1000000",
    blockNumber: n,
    enteredAt: T0,
  };
}

async function cleanup() {
  await db!.delete(challengeEntries).where(inArray(challengeEntries.challengeId, [OLD, NOW]));
  await db!.delete(challenges).where(inArray(challenges.id, [OLD, NOW]));
}

describe.skipIf(!db)("enteredAnyOther", () => {
  beforeAll(async () => {
    await cleanup();
    await db!.insert(challenges).values([week(OLD, T0), week(NOW, new Date(T0.getTime() + 7 * 86_400_000))]);
    await db!.insert(challengeEntries).values([
      entry(OLD, LINKED, 0xb0001),
      entry(NOW, ONLY_NOW, 0xb0002),
    ]);
  });
  afterAll(async () => {
    if (db) await cleanup();
    await client?.end();
  });

  it("is true when a linked wallet entered an earlier challenge", async () => {
    expect(await enteredAnyOther(db!, NOW, [PAST_PAYER, LINKED])).toBe(true);
  });

  it("ignores an entry in the current challenge", async () => {
    expect(await enteredAnyOther(db!, NOW, [ONLY_NOW])).toBe(false);
  });

  it("is false for a wallet that never entered", async () => {
    expect(await enteredAnyOther(db!, NOW, [NEVER])).toBe(false);
  });

  it("is false with no wallets", async () => {
    expect(await enteredAnyOther(db!, NOW, [])).toBe(false);
  });
});
