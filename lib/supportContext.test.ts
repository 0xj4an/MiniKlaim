import { describe, expect, it } from "vitest";
import { parseSupportContext, supportContextLines } from "./supportContext";

const RUN = "3f0c8a52-6a1e-4a1b-9c55-0d2a4b1f7e90";
const good = {
  screens: ["/", "/run", "/about"],
  walletHost: "minipay",
  posthogSession: "019b41c2-7d10-7c3e-8a55-1f2e3d4c5b6a",
  posthogId: "0x8f51dc0791cddddce08052fff939eb7cf0c17856",
  sentryEvent: "0123456789abcdef0123456789abcdef",
  lastRun: RUN,
  apiErrors: [
    { route: "/api/runs/[id]/claim", status: 504, secondsAgo: 75 },
    { route: "/api/hexes", status: 0, secondsAgo: 3 },
  ],
};

describe("support context", () => {
  it("keeps a full context and prints it", () => {
    const context = parseSupportContext(JSON.stringify(good));
    expect(context).toEqual(good);
    expect(supportContextLines(context!)).toEqual([
      "Screens: / > /run > /about",
      "Opened in: minipay",
      `Last run: ${RUN}`,
      "PostHog session: 019b41c2-7d10-7c3e-8a55-1f2e3d4c5b6a",
      "PostHog person: 0x8f51dc0791cddddce08052fff939eb7cf0c17856",
      "Sentry event: 0123456789abcdef0123456789abcdef",
      "API errors, latest last:",
      "  504 /api/runs/[id]/claim (1 min ago)",
      "  no answer /api/hexes (3 s ago)",
    ]);
  });

  it("drops anything that could carry a place, a link or a new line", () => {
    const context = parseSupportContext(
      JSON.stringify({
        ...good,
        screens: ["/run?near=6.2,-75.5", "/p/someone1", "https://evil.example"],
        posthogId: "x\nReply to: evil@example.com",
        lastRun: "6.2442,-75.5812",
        sentryEvent: 5,
        apiErrors: [
          { route: "/api/hexes?near=6.2,-75.5", status: 500, secondsAgo: 1 },
          { route: "/api/hexes", status: "500", secondsAgo: 1 },
          null,
        ],
      }),
    );
    expect(context).toMatchObject({
      screens: [],
      posthogId: null,
      lastRun: null,
      sentryEvent: null,
      apiErrors: [],
    });
  });

  it("answers null to junk", () => {
    for (const raw of [null, "", "{", "[]", "null", "x".repeat(3_000)]) {
      expect(parseSupportContext(raw)).toBeNull();
    }
  });
});
