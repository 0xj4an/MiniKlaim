import { describe, expect, it, vi } from "vitest";
import { linkPrecheckFor, precheckLinkCode } from "./linkPrecheck";

describe("linkPrecheckFor", () => {
  it("lets a valid code go on to the tx", () => {
    expect(linkPrecheckFor(200)).toEqual({ kind: "ok" });
  });

  it("stops an unknown or expired code before the wallet prompt", () => {
    expect(linkPrecheckFor(404)).toEqual({
      kind: "blocked",
      error: "code",
      status: 404,
    });
  });

  it("stops a code that belongs to this wallet's own player", () => {
    expect(linkPrecheckFor(409)).toEqual({
      kind: "blocked",
      error: "same",
      status: 409,
    });
  });

  it("falls open on rate limit, server errors and unreadable input", () => {
    // Redeem still checks the code against the tx sender; an outage of the
    // check must not block linking.
    for (const status of [400, 429, 500, 502, 503, 504]) {
      expect(linkPrecheckFor(status)).toEqual({ kind: "skipped", status });
    }
  });
});

describe("precheckLinkCode", () => {
  const address = "0x000000000000000000000000000000000000dEaD";

  it("posts the code and address to the chain's check endpoint", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await expect(
      precheckLinkCode("celo", "ABC123", address, fetchImpl),
    ).resolves.toEqual({ kind: "ok" });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/link/check?chain=celo",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "ABC123", address }),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("maps the server's answer", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 409 }));
    await expect(
      precheckLinkCode("celo", "ABC123", address, fetchImpl),
    ).resolves.toEqual({ kind: "blocked", error: "same", status: 409 });
  });

  it("falls open when the check does not answer in time", async () => {
    // A hung request must not leave the player on "sending".
    const fetchImpl = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason),
          );
        }),
    );
    await expect(
      precheckLinkCode("celo", "ABC123", address, fetchImpl, 10),
    ).resolves.toEqual({ kind: "skipped" });
  });

  it("falls open when the request itself fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(
      precheckLinkCode("celo", "ABC123", address, fetchImpl),
    ).resolves.toEqual({ kind: "skipped" });
  });
});
