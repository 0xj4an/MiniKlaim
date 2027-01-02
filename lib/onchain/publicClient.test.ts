import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { erc20Abi } from "viem";
import { celo } from "viem/chains";
import { dropsPublicClient } from "@/lib/drops/claim";
import { badgesPublicClient } from "@/lib/onchain/badges";
import { hexesPublicClient } from "@/lib/onchain/hexes";
import { clearSharedPublicClients, sharedPublicClient } from "@/lib/onchain/publicClient";

const TOKEN = "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e" as const;
const PLAYER = "0x000000000000000000000000000000000000dead" as const;
const SPENDER = "0x000000000000000000000000000000000000beef" as const;
const ONE = `0x${"0".repeat(63)}1`;

/** A fetch stub that answers every eth_call with 1, as one item or as a batch. */
function stubFetch() {
  const bodies: unknown[] = [];
  const fetchMock = vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    const answer = (r: { id: number }) => ({ jsonrpc: "2.0", id: r.id, result: ONE });
    const out = Array.isArray(body) ? body.map(answer) : answer(body);
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, bodies };
}

function fundsReads(client: ReturnType<typeof sharedPublicClient>) {
  return Promise.all([
    client.readContract({ address: TOKEN, abi: erc20Abi, functionName: "allowance", args: [PLAYER, SPENDER], authorizationList: undefined }),
    client.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [PLAYER], authorizationList: undefined }),
  ]);
}

describe("sharedPublicClient", () => {
  beforeEach(() => {
    clearSharedPublicClients();
    delete process.env.RPC_BATCH;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.RPC_BATCH;
    clearSharedPublicClients();
  });

  it("is one instance for the claim, challenge, badge and hex paths", () => {
    const a = dropsPublicClient();
    expect(dropsPublicClient()).toBe(a);
    expect(badgesPublicClient()).toBe(a);
    expect(hexesPublicClient()).toBe(a);
    expect(sharedPublicClient(celo)).toBe(a);
  });

  it("lives on globalThis, so every server chunk gets the same one", () => {
    const a = dropsPublicClient();
    const map = (globalThis as unknown as Record<symbol, Map<string, unknown>>)[
      Symbol.for("miniklaim.onchain.publicClients")
    ];
    expect([...map.values()]).toContain(a);
  });

  it("sends reads started together as one batched request", async () => {
    const { fetchMock, bodies } = stubFetch();
    const [allowance, balance] = await fundsReads(dropsPublicClient());
    expect(allowance).toBe(1n);
    expect(balance).toBe(1n);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Array.isArray(bodies[0])).toBe(true);
    expect((bodies[0] as unknown[]).length).toBe(2);
  });

  it("RPC_BATCH=off sends each read on its own, on another instance", async () => {
    const batched = dropsPublicClient();
    process.env.RPC_BATCH = "off";
    const single = dropsPublicClient();
    expect(single).not.toBe(batched);
    const { fetchMock, bodies } = stubFetch();
    await fundsReads(single);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies.every((b) => !Array.isArray(b))).toBe(true);
  });
});
