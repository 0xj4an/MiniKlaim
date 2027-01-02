import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hasKey: vi.fn(), linked: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/ownerKey", () => ({ requestHasOwnerKey: mocks.hasKey }));
vi.mock("@/lib/players", () => ({ addressesForPlayer: mocks.linked }));

import { GET } from "./route";

const A = "0x" + "a1".repeat(20);
const B = "0x" + "b2".repeat(20);

function call(address: string, key?: string) {
  return GET(
    new Request(`https://www.miniklaim.fun/api/users/${address}/linked`, {
      headers: key ? { "x-owner-key": key } : {},
    }),
    { params: Promise.resolve({ address }) },
  );
}

describe("GET /api/users/:address/linked", () => {
  beforeEach(() => {
    mocks.hasKey.mockReset();
    mocks.linked.mockReset().mockResolvedValue([A, B]);
  });

  it("gives the owner every linked wallet", async () => {
    mocks.hasKey.mockResolvedValue(true);
    const res = await call(A.toUpperCase().replace("0X", "0x"), "k");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ addresses: [A, B] });
    expect(mocks.hasKey).toHaveBeenCalledWith(expect.any(Request), A);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("gives anyone without the key only the asked wallet, and never reads the links", async () => {
    mocks.hasKey.mockResolvedValue(false);
    const res = await call(A);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ addresses: [A] });
    expect(mocks.linked).not.toHaveBeenCalled();
  });

  it("answers a stranger the same for a linked and an unlinked wallet", async () => {
    mocks.hasKey.mockResolvedValue(false);
    mocks.linked.mockResolvedValueOnce([A, B]).mockResolvedValueOnce([B]);
    const linked = await (await call(A)).json();
    const lone = await (await call(B)).json();
    expect(linked).toEqual({ addresses: [A] });
    expect(lone).toEqual({ addresses: [B] });
  });

  it("refuses a value that is not an address", async () => {
    const res = await call("not-a-wallet");
    expect(res.status).toBe(400);
    expect(mocks.hasKey).not.toHaveBeenCalled();
  });
});
