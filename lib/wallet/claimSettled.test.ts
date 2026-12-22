import { describe, expect, it } from "vitest";
import { parseClaimStatus, postSponsorAndSettle, waitForClaimSettled } from "./claimSettled";

function clock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("parseClaimStatus", () => {
  it("needs a numeric unminted", () => {
    expect(parseClaimStatus({ unminted: 0, mintStatus: "sponsored", txHash: "0xab" })).toEqual({
      unminted: 0,
      mintStatus: "sponsored",
      txHash: "0xab",
    });
    expect(parseClaimStatus({ unminted: "0" })).toBeNull();
    expect(parseClaimStatus(null)).toBeNull();
    expect(parseClaimStatus({ unminted: 3 })).toEqual({ unminted: 3, mintStatus: null, txHash: null });
  });
});

describe("waitForClaimSettled", () => {
  it("lands as soon as nothing is unminted", async () => {
    const c = clock();
    const seen: string[] = [];
    const answers = [json(200, { unminted: 12 }), json(200, { unminted: 0, txHash: "0x1" })];
    const out = await waitForClaimSettled("r1", "celo", { "x-run-token": "t" }, {
      ...c,
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen.push(url);
        expect((init.headers as Record<string, string>)["x-run-token"]).toBe("t");
        return answers.shift()!;
      }) as unknown as typeof fetch,
    });
    expect(out.result).toBe("landed");
    expect(out.status?.txHash).toBe("0x1");
    expect(seen).toEqual(["/api/runs/r1/sponsor-mint?chain=celo", "/api/runs/r1/sponsor-mint?chain=celo"]);
    expect(out.waitedMs).toBe(3000);
  });

  it("keeps asking through network errors and 5xx", async () => {
    const c = clock();
    let n = 0;
    const out = await waitForClaimSettled("r1", "celo", {}, {
      ...c,
      fetchImpl: (async () => {
        n += 1;
        if (n === 1) throw new TypeError("Load failed");
        if (n === 2) return json(504, {});
        return json(200, { unminted: 0 });
      }) as unknown as typeof fetch,
    });
    expect(out.result).toBe("landed");
    expect(n).toBe(3);
  });

  it("gives up after about 45 s", async () => {
    const c = clock();
    let n = 0;
    const out = await waitForClaimSettled("r1", "celo", {}, {
      ...c,
      fetchImpl: (async () => {
        n += 1;
        return json(200, { unminted: 4 });
      }) as unknown as typeof fetch,
    });
    expect(out.result).toBe("unknown");
    expect(out.status?.unminted).toBe(4);
    expect(out.waitedMs).toBeLessThanOrEqual(45_000);
    expect(n).toBe(16);
  });

  it("stops on a deferred claim", async () => {
    const c = clock();
    const out = await waitForClaimSettled("r1", "celo", {}, {
      ...c,
      fetchImpl: (async () => json(200, { unminted: 7, mintStatus: "sponsor_deferred" })) as unknown as typeof fetch,
    });
    expect(out.result).toBe("deferred");
  });

  it("stops at once when the server has no status route", async () => {
    const c = clock();
    let n = 0;
    const out = await waitForClaimSettled("r1", "celo", {}, {
      ...c,
      fetchImpl: (async () => {
        n += 1;
        return n === 1 ? json(405, {}) : json(404, { error: "not found" });
      }) as unknown as typeof fetch,
    });
    expect(out.result).toBe("unknown");
    expect(n).toBe(1);
  });
});

describe("postSponsorAndSettle", () => {
  const url = "/api/runs/r1/sponsor-mint?chain=celo";
  const init = { method: "POST" };
  const offline = (e: unknown) => e instanceof TypeError;

  it("passes a final answer straight through without waiting", async () => {
    let asked = 0;
    const out = await postSponsorAndSettle(url, init, async () => json(200, { ok: true }), async () => {
      asked += 1;
      return "landed";
    }, offline);
    expect(out.kind).toBe("answer");
    expect(asked).toBe(0);
  });

  it("turns a lost answer into success when the claim landed (ticket #7008C187)", async () => {
    const out = await postSponsorAndSettle(url, init, async () => {
      throw new TypeError("Load failed");
    }, async (why) => {
      expect(why).toBe("offline");
      return "landed";
    }, offline);
    expect(out).toEqual({ kind: "settled", result: "landed", why: "offline" });
  });

  it("throws the network error again when nothing landed", async () => {
    await expect(
      postSponsorAndSettle(url, init, async () => {
        throw new TypeError("Load failed");
      }, async () => "unknown", offline),
    ).rejects.toThrow("Load failed");
  });

  it("does not wait on errors that are not the network", async () => {
    let asked = 0;
    await expect(
      postSponsorAndSettle(url, init, async () => {
        throw new Error("boom");
      }, async () => {
        asked += 1;
        return "landed";
      }, offline),
    ).rejects.toThrow("boom");
    expect(asked).toBe(0);
  });

  it("waits after 202, 502 and 504", async () => {
    for (const status of [202, 502, 504]) {
      const ok = await postSponsorAndSettle(url, init, async () => json(status, {}), async () => "deferred", offline);
      expect(ok).toEqual({ kind: "settled", result: "deferred", why: `http_${status}` });
      const no = await postSponsorAndSettle(url, init, async () => json(status, {}), async () => "unknown", offline);
      expect(no).toEqual({ kind: "unsettled", status });
    }
  });
});
