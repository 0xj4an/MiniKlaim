import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs", () => ({ lastEventId: () => undefined }));
vi.mock("@/lib/analytics", () => ({ analyticsId: () => null, analyticsSession: () => null }));

const RUN = "3f0c8a52-6a1e-4a1b-9c55-0d2a4b1f7e90";
const OTHER = "9b1c8a52-6a1e-4a1b-9c55-0d2a4b1f7e91";
let m: typeof import("./supportContext");

beforeEach(async () => {
  vi.resetModules();
  m = await import("./supportContext");
});

describe("support context on the phone", () => {
  it("keeps the last screens and does not repeat one", () => {
    for (const s of ["/", "/run", "/run", "/me", "/about"]) m.noteScreen(s);
    expect(m.readSupportContext(0).screens).toEqual(["/run", "/me", "/about"]);
  });

  it("keeps the last five failures and their age", () => {
    m.noteRequest("/api/me", "/api/me", 200, 0);
    m.noteRequest("/api/me", "/api/me", null, 0);
    for (let i = 0; i < 6; i++) m.noteRequest("/api/hexes", "/api/hexes", 500 + i, i * 1_000);
    const { apiErrors } = m.readSupportContext(10_000);
    expect(apiErrors.map((e) => e.status)).toEqual([501, 502, 503, 504, 505]);
    expect(apiErrors[0].secondsAgo).toBe(9);
  });

  it("takes the run from the player's own requests only", () => {
    m.noteRequest(`/api/runs/${RUN}/finish`, "/api/runs/[id]/finish", 200, 0);
    m.noteRequest(`/api/runs/${OTHER}/summary`, "/api/runs/[id]/summary", 200, 0);
    expect(m.readSupportContext(0).lastRun).toBe(RUN);
  });
});
