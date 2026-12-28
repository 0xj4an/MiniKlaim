import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The whole referral path on a real database: the landing stores ?ref= on
// the phone, the wallet connects, the player runs, and the phone sends the
// ref to the real route, which saves it (B016-share-2: 7 landings, 0 saved).
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/referralFlow
const url = process.env.TEST_DATABASE_URL;

vi.mock("@/lib/ownerKey", () => ({ requestHasOwnerKey: async () => true }));
vi.mock("@/lib/wallet/ownerKey", () => ({ ownerKeyHeaders: async () => ({}) }));
vi.mock("@/lib/analytics", () => ({ track: () => {} }));

const SHARER = "0x00000000000000000000000000000000000ef101";
const FRIEND = "0x00000000000000000000000000000000000ef102";
const ALL = [SHARER, FRIEND];

type Mods = {
  db: typeof import("@/lib/db").db;
  schema: typeof import("@/lib/db/schema");
  orm: typeof import("drizzle-orm");
  ref: typeof import("@/lib/client/ref");
  submitReferral: typeof import("@/lib/client/referral").submitReferral;
  POST: typeof import("@/app/api/users/[address]/referral/route").POST;
  ensurePlayer: typeof import("@/lib/players").ensurePlayer;
};
let m: Mods;
let store: Map<string, string>;

function land(search: string) {
  (globalThis as { window?: unknown }).window = { location: { search } };
  m.ref.captureRef();
}

/** The phone's fetch, answered by the real route handler. */
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const path = String(input);
  const address = path.split("/")[3];
  return m.POST(new Request(`https://miniklaim.test${path}`, init), {
    params: Promise.resolve({ address }),
  });
}) as typeof fetch;

async function cleanup() {
  const { db, schema, orm } = m;
  const wallets = await db
    .select({ playerId: schema.playerWallets.playerId })
    .from(schema.playerWallets)
    .where(orm.inArray(schema.playerWallets.address, ALL));
  await db.delete(schema.runs).where(orm.inArray(schema.runs.userAddress, ALL));
  await db.delete(schema.playerWallets).where(orm.inArray(schema.playerWallets.address, ALL));
  await db.delete(schema.users).where(orm.inArray(schema.users.address, ALL));
  const pids = wallets.map((w) => w.playerId);
  if (pids.length) await db.delete(schema.players).where(orm.inArray(schema.players.id, pids));
}

/** A run by the friend; starting a run makes the wallet's users row. */
async function friendRuns(startedAt?: Date) {
  await m.db.insert(m.schema.users).values({ address: FRIEND }).onConflictDoNothing();
  await m.db.insert(m.schema.runs).values({ userAddress: FRIEND, claimTokenHash: "x", startedAt });
}

async function friendReferredBy(): Promise<string | null> {
  const { db, schema, orm } = m;
  const [row] = await db
    .select({ by: schema.players.referredByPlayer })
    .from(schema.playerWallets)
    .innerJoin(schema.players, orm.eq(schema.players.id, schema.playerWallets.playerId))
    .where(orm.eq(schema.playerWallets.address, FRIEND))
    .limit(1);
  return row?.by ?? null;
}

describe.skipIf(!url)("referral from landing to first run (database)", () => {
  let sharerId: string;

  beforeAll(async () => {
    // lib/db reads DATABASE_URL when it is first imported.
    process.env.DATABASE_URL = url;
    m = {
      db: (await import("@/lib/db")).db,
      schema: await import("@/lib/db/schema"),
      orm: await import("drizzle-orm"),
      ref: await import("@/lib/client/ref"),
      submitReferral: (await import("@/lib/client/referral")).submitReferral,
      POST: (await import("@/app/api/users/[address]/referral/route")).POST,
      ensurePlayer: (await import("@/lib/players")).ensurePlayer,
    };
  });

  beforeEach(async () => {
    store = new Map();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    await cleanup();
    const { db, schema } = m;
    const [p] = await db.insert(schema.players).values({}).returning({ id: schema.players.id });
    sharerId = p.id;
    await db.insert(schema.users).values({ address: SHARER, username: "test_crew_lead" });
    await db.insert(schema.playerWallets).values({ address: SHARER, chainId: 42220, playerId: p.id, isPrimary: true });
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  afterAll(async () => {
    if (m) {
      await cleanup();
      await (await import("@/lib/db")).pg.end();
    }
  });

  it("saves a friend who connects, runs, takes a name and only then sends the ref", async () => {
    land("?ref=test_crew_lead&src=wa");
    expect(store.get(m.ref.REF_KEY)).toBeTruthy();

    // First run: started after the click, before any player row exists.
    await friendRuns();
    // The name comes after the run (the username route makes the player).
    await m.ensurePlayer(FRIEND, 42220);
    await m.db
      .update(m.schema.users)
      .set({ username: "test_crew_friend" })
      .where(m.orm.eq(m.schema.users.address, FRIEND));

    await m.submitReferral(FRIEND, fetchImpl);

    expect(await friendReferredBy()).toBe(sharerId);
    expect(store.get(m.ref.REF_KEY)).toBeUndefined();
  });

  it("saves a friend whose phone sends the ref as soon as the wallet connects", async () => {
    land("?ref=test_crew_lead&src=x");
    await m.submitReferral(FRIEND, fetchImpl);
    expect(await friendReferredBy()).toBe(sharerId);

    // The first run afterwards changes nothing.
    await friendRuns();
    expect(await friendReferredBy()).toBe(sharerId);
  });

  it("does not credit a link opened by a player who was already running", async () => {
    await friendRuns(new Date(Date.now() - 86_400_000));
    await m.ensurePlayer(FRIEND, 42220);
    land("?ref=test_crew_lead");
    await m.submitReferral(FRIEND, fetchImpl);
    expect(await friendReferredBy()).toBeNull();
    // A definite answer: the phone stops sending it.
    expect(store.get(m.ref.REF_KEY)).toBeUndefined();
  });
});
