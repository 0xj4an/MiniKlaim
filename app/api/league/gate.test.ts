import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/league/read", () => ({
  leagueCard: vi.fn(async () => ({ level: "bronze" })),
  leagueBoard: vi.fn(async () => ({ members: [] })),
  leagueResult: vi.fn(async () => ({ finalRank: 1 })),
}));

const A = "0x00000000000000000000000000000000000a1001";
const B = "0x00000000000000000000000000000000000a1002";
const GROUP = "00000000-0000-0000-0000-000000000001";

async function call(path: "me" | "result" | "group", address: string | null) {
  const q = address ? `?address=${address}` : "";
  if (path === "me") {
    const { GET } = await import("@/app/api/league/me/route");
    return GET(new Request(`http://x/api/league/me${q}`));
  }
  if (path === "result") {
    const { GET } = await import("@/app/api/league/result/route");
    return GET(new Request(`http://x/api/league/result${q}`));
  }
  const { GET } = await import("@/app/api/league/[groupId]/route");
  return GET(new Request(`http://x/api/league/${GROUP}${q}`), {
    params: Promise.resolve({ groupId: GROUP }),
  });
}

describe("/api/league/* before 2026-12-21", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
    vi.stubEnv("LEAGUE_PREVIEW_ADDRESSES", A);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("answers 404 to a wallet outside the preview list", async () => {
    for (const p of ["me", "result", "group"] as const) {
      expect((await call(p, B)).status).toBe(404);
    }
    expect((await call("group", null)).status).toBe(404);
  });

  it("answers a preview wallet", async () => {
    for (const p of ["me", "result", "group"] as const) {
      expect((await call(p, A)).status).toBe(200);
    }
  });

  it("answers nobody when the list is empty", async () => {
    vi.stubEnv("LEAGUE_PREVIEW_ADDRESSES", "");
    expect((await call("me", A)).status).toBe(404);
  });

  it("answers everyone from 2026-12-21 00:00Z", async () => {
    vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
    vi.stubEnv("LEAGUE_PREVIEW_ADDRESSES", "");
    for (const p of ["me", "result", "group"] as const) {
      expect((await call(p, B)).status).toBe(200);
    }
  });
});
