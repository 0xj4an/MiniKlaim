/**
 * The address of the phone that sent a request, for per-IP limits and the
 * re-key audit trail.
 *
 * Caddy is the only thing in front of the app. For a peer it does not trust
 * it drops any X-Forwarded-For the client sent and writes the peer address;
 * for a trusted peer (the Cloudflare ranges in its `trusted_proxies`) it
 * appends the peer to the list it received. So the leftmost entry is
 * whatever the first hop wrote and can be chosen by the caller (B077), while
 * the entries on the right were each written by a hop we trust. Read from
 * the right and take the first address that is not one of those proxies.
 *
 * Keep TRUSTED_PROXIES in step with `trusted_proxies` in the VPS Caddyfile.
 */

// https://www.cloudflare.com/ips/ (as in the Caddyfile on 2026-12-23).
const TRUSTED_PROXIES = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
  "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
  "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

type Range = { v6: boolean; base: bigint; bits: number };

function parseV4(ip: string): bigint | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = BigInt(0);
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return null;
    n = (n << BigInt(8)) | BigInt(Number(p));
  }
  return n;
}

function parseV6(ip: string): bigint | null {
  if (!ip.includes(":")) return null;
  const [head, tail, ...rest] = ip.split("::");
  if (rest.length) return null;
  const left = head ? head.split(":") : [];
  const right = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - left.length - right.length;
  if (fill < 0 || (tail === undefined && left.length !== 8)) return null;
  const groups = [...left, ...Array<string>(fill).fill("0"), ...right];
  let n = BigInt(0);
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    n = (n << BigInt(16)) | BigInt(parseInt(g, 16));
  }
  return n;
}

const RANGES: Range[] = TRUSTED_PROXIES.map((cidr) => {
  const [addr, len] = cidr.split("/");
  const v6 = addr.includes(":");
  return { v6, base: (v6 ? parseV6(addr) : parseV4(addr)) as bigint, bits: Number(len) };
});

function isTrustedProxy(ip: string): boolean {
  const v6 = ip.includes(":");
  const n = v6 ? parseV6(ip) : parseV4(ip);
  if (n === null) return false;
  const width = v6 ? 128 : 32;
  return RANGES.some(
    (r) => r.v6 === v6 && n >> BigInt(width - r.bits) === r.base >> BigInt(width - r.bits),
  );
}

export function clientIp(request: Request): string {
  const hops = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    if (!isTrustedProxy(hops[i])) return hops[i];
  }
  // Every hop was a trusted proxy (or no header, as in `next dev`).
  return hops[0] || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/**
 * The key a per-IP limit counts under. An IPv6 user usually holds a whole
 * /64 and can pick a new address in it for free, so v6 is counted per /64
 * (T&S on #696); v4 stays per address.
 */
export function limitKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const n = parseV6(ip);
  if (n === null) return ip;
  return `${(n >> BigInt(64)).toString(16)}::/64`;
}
