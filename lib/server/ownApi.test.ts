import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ host: "miniklaim.fun", "x-forwarded-proto": "https" }),
}));

const profileGET = vi.fn(
  async (_req: Request, ctx: { params: Promise<{ username: string }> }) =>
    Response.json({ username: (await ctx.params).username }),
);
const summaryGET = vi.fn(
  async (_req: Request, ctx: { params: Promise<{ id: string }> }) =>
    Response.json({ id: (await ctx.params).id }),
);
vi.mock("@/app/api/profile/[username]/route", () => ({ GET: profileGET }));
vi.mock("@/app/api/runs/[id]/summary/route", () => ({ GET: summaryGET }));

import { fetchOwnApi } from "./ownApi";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fetchOwnApi in process", () => {
  it("answers the profile route without going to the network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchOwnApi("/api/profile/ada");
    expect(await res.json()).toEqual({ username: "ada" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers the run summary route without going to the network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const id = "d58ab1b4-9060-412c-b02e-4f0c7c996b34";
    const res = await fetchOwnApi(`/api/runs/${id}/summary`);
    expect(await res.json()).toEqual({ id });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the handler's own status", async () => {
    profileGET.mockResolvedValueOnce(Response.json({ error: "not found" }, { status: 404 }));
    const res = await fetchOwnApi("/api/profile/nobody");
    expect(res.status).toBe(404);
  });
});

describe("fetchOwnApi over the network", () => {
  it("asks through the address the request came in on", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await fetchOwnApi("/api/other/ada");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://miniklaim.fun/api/other/ada",
    );
  });

  it("falls back to the loopback address when the lookup fails", async () => {
    vi.stubEnv("PORT", "3000");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchOwnApi("/api/other/ada");
    expect(res.ok).toBe(true);
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://127.0.0.1:3000/api/other/ada",
    );
  });

  it("does not retry an answer, even a bad one", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(
      async () => new Response("no", { status: 404 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchOwnApi("/api/other/nobody");
    expect(res.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports the first failure when both addresses fail", async () => {
    const first = new TypeError("fetch failed");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(first)
      .mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchOwnApi("/api/other/ada")).rejects.toBe(first);
  });
});
