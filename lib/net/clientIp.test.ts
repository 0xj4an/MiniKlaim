import { describe, expect, it } from "vitest";
import { clientIp, limitKey } from "./clientIp";

const req = (xff?: string, realIp?: string) =>
  new Request("https://www.miniklaim.fun/api/x", {
    headers: {
      ...(xff !== undefined ? { "x-forwarded-for": xff } : {}),
      ...(realIp ? { "x-real-ip": realIp } : {}),
    },
  });

describe("clientIp", () => {
  it("takes the single address Caddy writes for a direct phone", () => {
    expect(clientIp(req("102.92.54.111"))).toBe("102.92.54.111");
  });

  it("ignores what the caller put on the left of the list", () => {
    // Sent through a Cloudflare edge: the caller wrote 1.2.3.4, Cloudflare
    // appended the real address, Caddy appended the edge.
    expect(clientIp(req("1.2.3.4, 102.92.54.111, 172.70.1.9"))).toBe("102.92.54.111");
  });

  it("skips trusted IPv6 edges too", () => {
    expect(clientIp(req("2001:db8::1, 2606:4700:10::ac43:1"))).toBe("2001:db8::1");
  });

  it("does not trust an address just outside a range", () => {
    expect(clientIp(req("9.9.9.9, 172.63.255.255"))).toBe("172.63.255.255");
  });

  it("falls back when there is no header", () => {
    expect(clientIp(req(undefined, "203.0.113.5"))).toBe("203.0.113.5");
    expect(clientIp(req())).toBe("unknown");
  });

  it("counts IPv6 per /64 and IPv4 per address", () => {
    expect(limitKey("2001:db8:1:2:aaaa::1")).toBe(limitKey("2001:db8:1:2:bbbb::9"));
    expect(limitKey("2001:db8:1:2::1")).not.toBe(limitKey("2001:db8:1:3::1"));
    expect(limitKey("102.92.54.111")).toBe("102.92.54.111");
  });
});
