import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { limitPath } from "@/lib/net/apiRoute";
import { middleware } from "./middleware";

let n = 0;
/** A fresh caller per test, so counters from other tests never mix in. */
function caller(): string {
  n += 1;
  return `203.0.113.${n}`;
}

function ask(path: string, ip: string, method = "GET", xff?: string) {
  return middleware(
    new NextRequest(`http://localhost${path}`, {
      method,
      headers: { "x-forwarded-for": xff ?? ip },
    }),
  );
}

describe("limitPath", () => {
  it("groups reads by route and keeps writes and NFT routes exact", () => {
    expect(limitPath("/api/users/0xabc/badges", false)).toBe("/api/users/[address]/badges");
    expect(limitPath("/api/runs/5f0c/claim", true)).toBe("/api/runs/5f0c/claim");
    expect(limitPath("/api/onchain/badges/12", false)).toBe("/api/onchain/badges/12");
    expect(limitPath("/api/onchain/hexes/8c66e09a1b2c3ff", false)).toBe(
      "/api/onchain/hexes/8c66e09a1b2c3ff",
    );
  });
});

describe("middleware rate limit", () => {
  it("counts reads of one route over many ids together", () => {
    const ip = caller();
    for (let i = 0; i < 60; i++) {
      expect(ask(`/api/users/0x${i.toString(16).padStart(40, "0")}`, ip).status).not.toBe(429);
    }
    expect(ask("/api/users/0x00000000000000000000000000000000000000ff", ip).status).toBe(429);
    // Another route of the same caller has its own count.
    expect(ask("/api/challenges/current", ip).status).not.toBe(429);
  });

  it("keeps each claim path on its own count", () => {
    const ip = caller();
    for (let i = 0; i < 30; i++) {
      expect(ask("/api/runs/00000000-0000-4000-8000-000000000001/claim", ip, "POST").status).not.toBe(429);
    }
    expect(ask("/api/runs/00000000-0000-4000-8000-000000000001/claim", ip, "POST").status).toBe(429);
    expect(ask("/api/runs/00000000-0000-4000-8000-000000000002/claim", ip, "POST").status).not.toBe(429);
  });

  it("reads the caller from the right of X-Forwarded-For, not the spoofable left", () => {
    const ip = caller();
    for (let i = 0; i < 60; i++) {
      // A new made-up leftmost entry each time, the real peer on the right.
      expect(ask("/api/leaderboard", ip, "GET", `198.51.100.${i}, ${ip}`).status).not.toBe(429);
    }
    expect(ask("/api/leaderboard", ip, "GET", `198.51.100.250, ${ip}`).status).toBe(429);
  });

  it("counts an IPv6 caller per /64", () => {
    for (let i = 0; i < 60; i++) {
      expect(ask("/api/stats", `2001:db8:1:2::${(i + 1).toString(16)}`).status).not.toBe(429);
    }
    expect(ask("/api/stats", "2001:db8:1:2::ffff").status).toBe(429);
  });
});
