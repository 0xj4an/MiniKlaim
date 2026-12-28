import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// B084: the player read answers 503 past its budget instead of holding the
// request, and never answers { user: null } for a slow read.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const slow = { name: 0 };
const A = "0x00000000000000000000000000000000000b0842";

// Every db.select() chain resolves to these rows.
const rows: { value: unknown[] } = { value: [] };
const chain: Record<string, unknown> = {};
for (const k of ["select", "from", "where", "limit"]) chain[k] = () => chain;
chain.then = (ok: (v: unknown[]) => unknown) => Promise.resolve(rows.value).then(ok);
vi.mock("@/lib/db", () => ({ db: { select: () => chain } }));
vi.mock("@/lib/players", () => ({
  usernameForAddress: async () => {
    await sleep(slow.name);
    return "runner";
  },
  addressesForPlayer: async (a: string) => [a],
}));
vi.mock("@/lib/referralCode", () => ({ inviteCodeOpen: async () => true }));

type Handler = (request: Request, ctx: { params: Promise<{ address: string }> }) => Promise<Response>;
let GET: Handler;
let forgetAllUserReads: () => void;
const ask = () =>
  GET(new Request(`http://test/api/users/${A}?chain=celo`), { params: Promise.resolve({ address: A }) });

describe("GET /api/users/:address, deadline", () => {
  beforeAll(async () => {
    process.env.USER_ROUTE_BUDGET_MS = "200";
    ({ GET } = await import("./route"));
    ({ forgetAllUserReads } = await import("@/lib/profile/userReadCache"));
  });
  afterAll(() => {
    delete process.env.USER_ROUTE_BUDGET_MS;
  });
  beforeEach(() => {
    slow.name = 0;
    rows.value = [];
    forgetAllUserReads();
  });

  it("answers the player when in time", async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user.username).toBe("runner");
    expect(body.user.address).toBe(A);
    expect(body.user.inviteCodeOpen).toBe(true);
  });

  it("answers 503 with no user field past the budget", async () => {
    slow.name = 2_000;
    const t = Date.now();
    const res = await ask();
    expect(Date.now() - t).toBeLessThan(400);
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("3");
    const body = await res.json();
    expect("user" in body).toBe(false);
  });

  it("answers the kept copy at once when a rebuild is slow", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      expect((await ask()).status).toBe(200);
      vi.setSystemTime(Date.now() + 61_000);
      slow.name = 2_000;
      const t = performance.now();
      const res = await ask();
      expect(performance.now() - t).toBeLessThan(150);
      expect(res.status).toBe(200);
      expect((await res.json()).user.username).toBe("runner");
    } finally {
      vi.useRealTimers();
    }
  });
});
