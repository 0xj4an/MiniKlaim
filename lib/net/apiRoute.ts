/**
 * The route template of an API path: `/api/users/0x.../badges?x=1` as
 * `/api/users/[address]/badges`. Used for analytics names (lib/client/
 * uiNames) and for the middleware's per-route rate limit key, so a walk over
 * ids counts as one route.
 */
/** Routes whose next segment is a parameter: app/api/<path>/[param]. */
const PARAM_UNDER: Record<string, string> = {
  "/api/challenges": "[id]",
  "/api/profile": "[username]",
  "/api/users": "[address]",
  "/api/runs": "[id]",
  "/api/onchain/badges": "[id]",
  "/api/onchain/hexes": "[id]",
  "/api/league": "[groupId]",
};
const FIXED = new Set(["/api/challenges/current", "/api/league/me", "/api/league/result"]);

/** `/api/users/0x.../badges?x=1` as `/api/users/[address]/badges`. */
export function apiRoute(pathname: string): string {
  let route = "";
  for (const seg of (pathname.split("?")[0] ?? "").split("/").filter(Boolean)) {
    const param = FIXED.has(`${route}/${seg}`) ? undefined : PARAM_UNDER[route];
    // A route folder is lowercase words; anything else is data.
    route += `/${param ?? (/^[a-z][a-z-]*$/.test(seg) ? seg : "[id]")}`;
  }
  return route || "/";
}

/**
 * What a request counts under, next to the caller's IP. A read counts per
 * route, so walking ids (`/api/users/0x...` for many wallets) is one route
 * and not a fresh 60 per id. A write keeps its exact path: a player
 * claiming several runs gets 30 a minute for each run, as before. The
 * token metadata and image routes under /api/onchain keep their exact path
 * too: marketplaces and indexers crawl them id by id, and the NFT routes
 * have their own per-IP bucket (lib/onchain/nftRateLimit).
 */
export function limitPath(pathname: string, isWrite: boolean): string {
  if (isWrite || pathname.startsWith("/api/onchain/")) return pathname;
  return apiRoute(pathname);
}
