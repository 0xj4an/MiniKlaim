import { eq, inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { hexes, runs, sponsoredMints, users } from "@/lib/db/schema";

// The daily CELO ceiling on sponsored claim gas (B021), against a real
// database with the chain mocked. CI has no database, so it is skipped there:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/onchain/sponsorBudget.db.test.ts

const chain = vi.hoisted(() => ({
  sent: [] as string[][],
  n: 0,
}));

vi.mock("@/lib/onchain/hexes", async (orig) => {
  const actual = await orig<typeof import("@/lib/onchain/hexes")>();
  return {
    ...actual,
    captureBatch: vi.fn(async (_player: string, ids: string[]) => {
      chain.sent.push(ids);
      chain.n += 1;
      return { ok: true, txHash: `0x${chain.n.toString(16).padStart(64, "0")}` };
    }),
    hexesPublicClient: () => ({
      // 25 gwei: 0.0001 CELO per recorded hex, 0.005 CELO base per tx.
      getGasPrice: async () => 25_000_000_000n,
      getBalance: async () => 10n ** 21n,
      waitForTransactionReceipt: async () => ({
        status: "success",
        gasUsed: 100_000n,
        effectiveGasPrice: 25_000_000_000n,
      }),
    }),
  };
});

vi.mock("@/lib/players", () => ({
  addressesForPlayer: async (a: string) => [a.toLowerCase()],
}));

const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0210";
const B = "0x00000000000000000000000000000000000b0211";
const C = "0x00000000000000000000000000000000000b0212";
const ID = (n: number) => `b0210000-0000-4000-8000-00000000000${n}`;
const IDS = [1, 2, 3].map(ID);
const TX = `0x${"cd".repeat(32)}`;
const CELO = 10n ** 18n;

let sponsorRunHexes: typeof import("./sponsor").sponsorRunHexes;
let settleBacklog: typeof import("./settleBacklog").settleBacklog;
let sponsorSpendToday: typeof import("./sponsorBudget").sponsorSpendToday;
let reserveBadgeBudget: typeof import("./sponsorBudget").reserveBadgeBudget;
let settleBadgeReservation: typeof import("./sponsorBudget").settleBadgeReservation;

async function runWith(n: number, user: string, count: number) {
  await db!.insert(runs).values({
    id: ID(n),
    userAddress: user,
    startedAt: new Date(Date.now() - 2 * 3_600_000),
    endedAt: new Date(Date.now() - 3_600_000),
  });
  await db!.insert(hexes).values(
    Array.from({ length: count }, (_, i) => ({
      h3Id: `b021-${n}-${i}`,
      ownerAddress: user,
      runId: ID(n),
    })),
  );
}

async function spent(
  user: string,
  celo: bigint,
  createdAt?: Date,
  kind: "hexes" | "backlog" | "badges" | "tokens" = "hexes",
) {
  await db!.insert(sponsoredMints).values({
    userAddress: user,
    kind,
    count: 1,
    txHash: TX,
    feeWei: celo.toString(),
    ...(createdAt ? { createdAt } : {}),
  });
}

async function pendingOf(n: number): Promise<number> {
  const rows = await db!
    .select({ m: hexes.mintedAt })
    .from(hexes)
    .where(eq(hexes.runId, ID(n)));
  return rows.filter((r) => r.m === null).length;
}

async function statusOf(n: number) {
  return (await db!.select().from(runs).where(eq(runs.id, ID(n))))[0]?.mintStatus;
}

async function clean() {
  await db!.delete(hexes).where(like(hexes.h3Id, "b021-%"));
  await db!.delete(runs).where(inArray(runs.id, IDS));
  await db!.delete(sponsoredMints).where(inArray(sponsoredMints.userAddress, [A, B, C]));
}

describe.skipIf(!db)("daily sponsor ceiling (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.NEXT_PUBLIC_CELO_HEXES_RECORDS = "1";
    ({ sponsorRunHexes } = await import("./sponsor"));
    ({ settleBacklog } = await import("./settleBacklog"));
    ({ sponsorSpendToday, reserveBadgeBudget, settleBadgeReservation } =
      await import("./sponsorBudget"));
    await db!
      .insert(users)
      .values([{ address: A }, { address: B }, { address: C }])
      .onConflictDoNothing();
  });

  beforeEach(async () => {
    await clean();
    chain.sent = [];
    delete process.env.SPONSOR_DAILY_CELO_CAP;
  });

  afterEach(() => {
    delete process.env.SPONSOR_DAILY_CELO_CAP;
  });

  afterAll(async () => {
    if (db) await clean();
    await client?.end();
  });

  it("counts today's fees only, in total and per player", async () => {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    await spent(A, 2n * CELO);
    await spent(B, 3n * CELO);
    await spent(A, 50n * CELO, new Date(startOfDay.getTime() - 60_000));
    const s = await sponsorSpendToday(db as never, [A.toUpperCase().replace("0X", "0x")]);
    expect(s.playerWei).toBe(2n * CELO);
    // Other test data may share the database: at least our 5 CELO, never
    // yesterday's 50.
    expect(s.totalWei >= 5n * CELO).toBe(true);
    expect(s.totalWei < 50n * CELO).toBe(true);
  });

  it("with no ceiling, mints exactly as before and records the fee", async () => {
    await runWith(1, A, 10);
    const r = await sponsorRunHexes(db as never, { runId: ID(1), player: A as never, chainKey: "celo" });
    expect(r).toMatchObject({ status: "sponsored", minted: 10, left: 0 });
    expect(chain.sent).toHaveLength(1);
    expect(await pendingOf(1)).toBe(0);
    const [row] = await db!
      .select()
      .from(sponsoredMints)
      .where(eq(sponsoredMints.userAddress, A));
    expect(row.feeWei).toBe((100_000n * 25_000_000_000n).toString());
  });

  it("over the ceiling, defers: nothing is sent and the blocks stay", async () => {
    process.env.SPONSOR_DAILY_CELO_CAP = "1";
    // Someone else already spent today's whole ceiling.
    await spent(C, 1n * CELO);
    await runWith(1, A, 10);
    const r = await sponsorRunHexes(db as never, { runId: ID(1), player: A as never, chainKey: "celo" });
    expect(r).toMatchObject({ status: "sponsor_deferred", minted: 0, left: 10 });
    expect(chain.sent).toHaveLength(0);
    expect(await pendingOf(1)).toBe(10);
    expect(await statusOf(1)).toBe("sponsor_deferred");
  });

  it("a player past 25% of the ceiling is deferred while others still mint", async () => {
    process.env.SPONSOR_DAILY_CELO_CAP = "1";
    await spent(A, CELO / 4n);
    await runWith(1, A, 10);
    await runWith(2, B, 10);
    const a = await sponsorRunHexes(db as never, { runId: ID(1), player: A as never, chainKey: "celo" });
    const b = await sponsorRunHexes(db as never, { runId: ID(2), player: B as never, chainKey: "celo" });
    expect(a.status).toBe("sponsor_deferred");
    expect(b).toMatchObject({ status: "sponsored", minted: 10 });
    expect(await pendingOf(1)).toBe(10);
    expect(await pendingOf(2)).toBe(0);
  });

  it("the next day, the backlog mints the deferred run under the new day's ceiling", async () => {
    process.env.SPONSOR_DAILY_CELO_CAP = "1";
    await runWith(1, A, 10);
    await db!.update(runs).set({ mintStatus: "sponsor_deferred" }).where(eq(runs.id, ID(1)));
    // Yesterday's spend does not count against today.
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    await spent(C, 1n * CELO, new Date(startOfDay.getTime() - 60_000));
    // Ended an hour ago, so only its deferred status brings it in early.
    const res = await settleBacklog(client!, { minAge: "24 hours", maxHexes: 5_000 });
    expect(res.settled).toBeGreaterThanOrEqual(10);
    expect(await pendingOf(1)).toBe(0);
    expect(await statusOf(1)).toBe("sponsored");
    const rows = await db!
      .select()
      .from(sponsoredMints)
      .where(eq(sponsoredMints.userAddress, A));
    expect(rows.some((r) => r.kind === "backlog" && r.feeWei !== null)).toBe(true);
  });

  it("the backlog stops when today's ceiling is spent", async () => {
    process.env.SPONSOR_DAILY_CELO_CAP = "1";
    await spent(C, 1n * CELO);
    await runWith(1, A, 10);
    await db!.update(runs).set({ mintStatus: "sponsor_deferred" }).where(eq(runs.id, ID(1)));
    const res = await settleBacklog(client!, { minAge: "24 hours", maxHexes: 5_000 });
    expect(res.stopped).toBe("budget-cap");
    expect(await pendingOf(1)).toBe(10);
  });

  it("each ceiling counts its own spend: claims are blocks and backlog, badges apart", async () => {
    await spent(A, 1n * CELO, undefined, "hexes");
    await spent(B, 2n * CELO, undefined, "backlog");
    await spent(C, 4n * CELO, undefined, "badges");
    await spent(C, 8n * CELO, undefined, "tokens");
    const claims = await sponsorSpendToday(db as never, [A]);
    expect(claims).toEqual({ totalWei: 3n * CELO, playerWei: 1n * CELO });
    const badges = await sponsorSpendToday(db as never, [C], "badges");
    expect(badges).toEqual({ totalWei: 4n * CELO, playerWei: 4n * CELO });
  });

  it("badge spend does not take room from the claim ceiling", async () => {
    process.env.SPONSOR_DAILY_CELO_CAP = "1";
    await spent(C, 5n * CELO, undefined, "badges");
    await runWith(1, A, 10);
    const a = await sponsorRunHexes(db as never, { runId: ID(1), player: A as never, chainKey: "celo" });
    expect(a).toMatchObject({ status: "sponsored", minted: 10 });
  });

  it("parallel badge reservations never take more than the day's badge ceiling", async () => {
    // 25 gwei: 0.005 CELO base, 0.0025 per badge. 0.02 CELO fits 6 badges in
    // one tx, but each 3-badge tx costs 0.0125, so only one of them fits.
    const gasPrice = 25_000_000_000n;
    const capWei = 20_000_000_000_000_000n;
    const got = await Promise.all(
      [A, B, C, A].map((player) =>
        reserveBadgeBudget(db as never, { capWei, gasPrice, player, runId: null, want: 3 }),
      ),
    );
    const held = got.filter((r) => r !== null);
    // 0.0125 is reserved first, leaving 0.0075: one more badge fits (0.0075 for 1).
    expect(held.reduce((n, r) => n + r!.count, 0)).toBe(4);
    const spend = await sponsorSpendToday(db as never, [], "badges");
    expect(spend.totalWei <= capWei).toBe(true);
  });

  it("a reservation given back frees its room, a used one keeps the tx", async () => {
    const gasPrice = 25_000_000_000n;
    const capWei = 20_000_000_000_000_000n;
    const r = await reserveBadgeBudget(db as never, { capWei, gasPrice, player: A, runId: null, want: 3 });
    expect(r?.count).toBe(3);
    await settleBadgeReservation(db as never, r!, null);
    expect((await sponsorSpendToday(db as never, [], "badges")).totalWei).toBe(0n);
    const r2 = await reserveBadgeBudget(db as never, { capWei, gasPrice, player: B, runId: null, want: 2 });
    await settleBadgeReservation(db as never, r2!, { txHash: TX, count: 2 });
    const rows = await db!.select().from(sponsoredMints).where(eq(sponsoredMints.userAddress, B));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "badges", count: 2, txHash: TX });
  });

  it("a reservation nobody settled expires and frees its room", async () => {
    const gasPrice = 25_000_000_000n;
    const capWei = 12_500_000_000_000_000n; // 3 badges, exactly
    const r = await reserveBadgeBudget(db as never, { capWei, gasPrice, player: A, runId: null, want: 3 });
    expect(r?.count).toBe(3);
    expect(
      await reserveBadgeBudget(db as never, { capWei, gasPrice, player: B, runId: null, want: 3 }),
    ).toBeNull();
    // The request died: its row is still pending, 11 minutes later.
    await db!
      .update(sponsoredMints)
      .set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(sponsoredMints.id, r!.id));
    const again = await reserveBadgeBudget(db as never, { capWei, gasPrice, player: B, runId: null, want: 3 });
    expect(again?.count).toBe(3);
    const left = await db!.select().from(sponsoredMints).where(eq(sponsoredMints.id, r!.id));
    expect(left).toHaveLength(0);
  });

  it("a mint sent after its reservation expired is still recorded", async () => {
    const gasPrice = 25_000_000_000n;
    const capWei = 12_500_000_000_000_000n; // 3 badges, exactly
    const r = await reserveBadgeBudget(db as never, { capWei, gasPrice, player: C, runId: null, want: 3 });
    expect(r?.count).toBe(3);
    // The mint waited in the queue past the expiry; another reservation swept its row.
    await db!
      .update(sponsoredMints)
      .set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(sponsoredMints.id, r!.id));
    await reserveBadgeBudget(db as never, { capWei, gasPrice, player: A, runId: null, want: 1 });
    expect(await db!.select().from(sponsoredMints).where(eq(sponsoredMints.id, r!.id))).toHaveLength(0);
    // The tx went out anyway: settling records it.
    await settleBadgeReservation(db as never, r!, { txHash: TX, count: 3 });
    const rows = await db!.select().from(sponsoredMints).where(eq(sponsoredMints.userAddress, C));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "badges", count: 3, txHash: TX, feeWei: r!.feeWei.toString() });
    const spend = await sponsorSpendToday(db as never, [C], "badges");
    expect(spend.playerWei).toBe(r!.feeWei);
  });
});
