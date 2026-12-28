import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { latLngToCell } from "h3-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hexes, runHolds, runs, sponsoredMints, users } from "@/lib/db/schema";
import type { SponsorRunResult } from "@/lib/onchain/sponsor";
import { hashRunToken, RUN_TOKEN_HEADER } from "@/lib/onchain/sponsorRules";

// B081: a sponsored claim whose receipt is slow answers 202 with the tx hash
// and finishes in the background; GET tells the client how it ended. CI has
// no database, so it is skipped there:
// TEST_DATABASE_URL=postgresql://... npx vitest run "app/api/runs/[id]/sponsor-mint"
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;
const db = client ? drizzle(client) : null;

const A = "0x00000000000000000000000000000000000b0810";
const RUN = "b0810000-0000-4000-8000-000000000001";
const TOKEN = "b081-run-token";
const TX = `0x${"81".repeat(32)}`;
const cells = [0, 1].map((i) => latLngToCell(6.21, -75.57 + i * 0.0002, 12));

/** The relayer: sends at once, then the receipt lands when the test says so. */
let mined: () => void = () => {};
let receiptAfter: Promise<void> = Promise.resolve();
const sponsorRunHexes = vi.fn(
  async (_db: unknown, opts: { runId: string; onSent?: (h: string) => void }) => {
    opts.onSent?.(TX);
    await receiptAfter;
    await db!.update(hexes).set({ mintedAt: sql`now()`, mintTxHash: TX }).where(inArray(hexes.h3Id, cells));
    await db!.insert(sponsoredMints).values({ userAddress: A, runId: opts.runId, kind: "hexes", count: 2, txHash: TX });
    await db!.update(runs).set({ mintStatus: "sponsored" }).where(eq(runs.id, opts.runId));
    return { status: "sponsored", minted: 2, left: 0, txHash: TX } satisfies SponsorRunResult;
  },
);

vi.mock("@/lib/onchain/sponsor", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/onchain/sponsor")>()),
  relayerFundsClaims: async () => true,
  sponsorRunHexes: (...a: Parameters<typeof sponsorRunHexes>) => sponsorRunHexes(...a),
}));

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
let POST: Handler;
let GET: Handler;
const call = (h: Handler, method: string, token: string | null = TOKEN) =>
  h(
    new Request(`http://test/api/runs/${RUN}/sponsor-mint?chain=celo`, {
      method,
      headers: token ? { [RUN_TOKEN_HEADER]: token } : {},
    }),
    { params: Promise.resolve({ id: RUN }) },
  );

describe.skipIf(!db)("/api/runs/:id/sponsor-mint, slow receipt (database)", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.SPONSOR_SENT_WAIT_MS = "50";
    ({ POST, GET } = await import("./route"));
  });

  const clean = async () => {
    await db!.delete(hexes).where(inArray(hexes.h3Id, cells));
    await db!.delete(sponsoredMints).where(eq(sponsoredMints.userAddress, A));
    await db!.delete(runHolds).where(eq(runHolds.runId, RUN));
    await db!.delete(runs).where(eq(runs.id, RUN));
  };
  beforeEach(async () => {
    await clean();
    sponsorRunHexes.mockClear();
    await db!.insert(users).values({ address: A }).onConflictDoNothing();
    await db!.insert(runs).values({
      id: RUN,
      userAddress: A,
      claimTokenHash: hashRunToken(TOKEN),
      startedAt: new Date(Date.now() - 3_600_000),
      endedAt: new Date(Date.now() - 600_000),
    });
    await db!.insert(hexes).values(cells.map((h3Id) => ({ h3Id, ownerAddress: A, runId: RUN })));
  });
  afterAll(async () => {
    await clean();
    await db!.delete(users).where(eq(users.address, A));
    delete process.env.SPONSOR_SENT_WAIT_MS;
    await client!.end();
  });

  it("answers 202 with the tx hash when the receipt is slow, and GET shows it mined later", async () => {
    receiptAfter = new Promise<void>((resolve) => {
      mined = resolve;
    });
    const res = await call(POST, "POST");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, pending: true, txHash: TX, minted: 0 });

    // The client's own wait ran out; the mint is still going.
    const during = await (await call(GET, "GET")).json();
    expect(during).toEqual({ unminted: 2, mintStatus: null, txHash: null, pendingTx: null, inProgress: true });
    const again = await call(POST, "POST");
    expect(again.status).toBe(409);
    expect(sponsorRunHexes).toHaveBeenCalledTimes(1);

    // Then the tx is mined and the background finishes.
    mined();
    await sponsorRunHexes.mock.results[0].value;
    await new Promise((r) => setTimeout(r, 20));
    const after = await (await call(GET, "GET")).json();
    expect(after).toEqual({ unminted: 0, mintStatus: "sponsored", txHash: TX, pendingTx: null, inProgress: false });
  });

  it("answers 200 as before when the receipt comes in time", async () => {
    receiptAfter = Promise.resolve();
    const res = await call(POST, "POST");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, minted: 2, left: 0, txHash: TX });
  });

  it("GET needs the run token", async () => {
    expect((await call(GET, "GET", null)).status).toBe(403);
    expect((await call(GET, "GET", "someone-else")).status).toBe(403);
  });

  it("a run on a Trust and Safety hold answers deferred and the relayer sends nothing (B073)", async () => {
    await db!.insert(runHolds).values({ runId: RUN, reason: "test case", heldBy: "test" });
    const res = await call(POST, "POST");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, minted: 0, capped: false, deferred: true, held: true, autoMintAt: null });
    expect(sponsorRunHexes).not.toHaveBeenCalled();
  });
});
