import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { playerWallets, players, users } from "@/lib/db/schema";

// The name POST answers inviteCodeOpen the way GET /api/users/[address] does.
// TEST_DATABASE_URL=postgresql://... npx vitest run "app/api/users/[address]/username/route.db.test.ts"
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const NEW = "0x00000000000000000000000000000000000b0b01";
const INVITED = "0x00000000000000000000000000000000000b0b02";
const ALL = [NEW, INVITED];

type Handler = (
  request: Request,
  ctx: { params: Promise<{ address: string }> },
) => Promise<Response>;
let username: Handler;
let getUser: Handler;

const call = (h: Handler, address: string, body?: unknown) =>
  h(
    new Request(
      `http://test/api/users/${address}${body ? "/username" : ""}`,
      body
        ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {},
    ),
    { params: Promise.resolve({ address }) },
  );

let inviter = "";
const cleanup = async () => {
  const wallets = await db!
    .select({ playerId: playerWallets.playerId })
    .from(playerWallets)
    .where(inArray(playerWallets.address, ALL));
  await db!.delete(playerWallets).where(inArray(playerWallets.address, ALL));
  const ids = [...wallets.map((w) => w.playerId), ...(inviter ? [inviter] : [])];
  if (ids.length > 0) await db!.delete(players).where(inArray(players.id, ids));
  await db!.delete(users).where(inArray(users.address, ALL));
  inviter = "";
};

describe.skipIf(!db)("POST username answers inviteCodeOpen (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ POST: username } = await import("./route"));
    ({ GET: getUser } = await import("../route"));
  });
  beforeEach(cleanup);
  afterAll(async () => {
    await cleanup();
    await client!.end();
  });

  it("is open for a brand-new wallet's first name, as GET says", async () => {
    const res = await call(username, NEW, { username: "brand_new_b0b" });
    expect(res.status).toBe(200);
    const { user } = (await res.json()) as { user: { username: string; inviteCodeOpen?: boolean } };
    expect(user.username).toBe("brand_new_b0b");
    expect(user.inviteCodeOpen).toBe(true);
    const got = (await (await call(getUser, NEW)).json()) as { user: { inviteCodeOpen: boolean } };
    expect(got.user.inviteCodeOpen).toBe(user.inviteCodeOpen);
  });

  it("is closed for a player who already has an inviter, as GET says", async () => {
    [{ id: inviter }] = await db!.insert(players).values({}).returning({ id: players.id });
    const [{ id: mine }] = await db!
      .insert(players)
      .values({ referredByPlayer: inviter })
      .returning({ id: players.id });
    await db!.insert(users).values({ address: INVITED });
    await db!.insert(playerWallets).values({ address: INVITED, chainId: 42220, playerId: mine });
    const res = await call(username, INVITED, { username: "invited_b0b" });
    expect(res.status).toBe(200);
    const { user } = (await res.json()) as { user: { inviteCodeOpen?: boolean } };
    expect(user.inviteCodeOpen).toBe(false);
    const got = (await (await call(getUser, INVITED)).json()) as { user: { inviteCodeOpen: boolean } };
    expect(got.user.inviteCodeOpen).toBe(false);
  });
});
