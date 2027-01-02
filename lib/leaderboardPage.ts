import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { getRanking, type Ranking } from "@/lib/leaderboardRanking";
import { evaluateBadges, type BadgeStats } from "@/lib/onchain/badgeCatalog";
import { processShared } from "@/lib/processShared";

export type LeaderboardEntry = {
  address: string;
  username: string | null;
  hexCount: number;
  runCount: number;
  countries: string[];
  badges: string[];
  /** On-chain ids of the badges earned, so the client can group them. */
  badgeIds: number[];
  /** Other wallets of a top-10 player; empty from rank 11 on. */
  linked: string[];
};

/** The largest page the route will serve, so one build covers every page. */
export const MAX_PAGE = 100;

/**
 * Entries that carry their linked wallets: the top 10, the players the map
 * paints in their own color (lib/map/topColors TOP_COLOR_COUNT).
 */
export const LINKED_FOR_TOP = 10;

/**
 * The top page, enriched and shared.
 *
 * Caching the ranking took the endpoint from ~1.0 s to ~0.55 s and left a
 * floor of ~300 ms that was not the ranking: four more queries ran per
 * request, over the page's addresses, and they are what the remaining time
 * was. Each row's extras depend only on its own address, so the top 100 is
 * built once and a smaller page is a slice of it: a page of 10 and a page of
 * 100 now cost the same nothing.
 *
 * Built once per ranking (lib/leaderboardRanking), not on a timer of its
 * own, and kept with the ranking it came from, so the route places the
 * pinned "me" row with that same ranking. With two timers the page rebuilt
 * from the ranking's stale copy and then kept old rows for a whole TTL while
 * the ranking moved on: at 5 minutes the board and the pinned row disagreed
 * for 281 s (QA on 903). When the ranking is newer than the page, the old
 * page and its ranking are served at once while the new page builds, so
 * nobody waits and the two never disagree.
 *
 * On globalThis (lib/processShared): the boot warm fills it from
 * instrumentation's copy of this module and the route reads its own copy.
 * As a module-level cache the warm filled a Map no route read, and the
 * first call after the 887 deploy still took 8.85 s (28 Dec 2026).
 */
export type LeaderboardPage = { entries: LeaderboardEntry[]; ranking: Ranking };

const state = processShared("leaderboardPage.byRanking", () => ({
  page: null as LeaderboardPage | null,
  building: null as Promise<LeaderboardPage> | null,
  buildingFor: -1,
  // Bumped by clear(): a build that started before it must not write back.
  gen: 0,
}));

export function clearLeaderboardPageCache(): void {
  state.page = null;
  state.building = null;
  state.buildingFor = -1;
  state.gen += 1;
}

/** The top page and the ranking it was built from. */
export async function getLeaderboardPage(): Promise<LeaderboardPage> {
  const ranking = await getRanking();
  const page = state.page;
  if (page && page.ranking.builtAt >= ranking.builtAt) return page;
  const building = rebuild(ranking);
  if (page) {
    // Served without waiting; a failed build is retried by the next caller.
    building.catch(() => {});
    return page;
  }
  return building;
}

export async function getLeaderboardTop(): Promise<LeaderboardEntry[]> {
  return (await getLeaderboardPage()).entries;
}

function rebuild(ranking: Ranking): Promise<LeaderboardPage> {
  if (state.building && state.buildingFor === ranking.builtAt) return state.building;
  const gen = state.gen;
  const started: Promise<LeaderboardPage> = build(ranking)
    .then((entries) => {
      const built = { entries, ranking };
      if (state.gen === gen && (!state.page || state.page.ranking.builtAt <= ranking.builtAt)) {
        state.page = built;
      }
      return built;
    })
    .finally(() => {
      if (state.building === started) {
        state.building = null;
        state.buildingFor = -1;
      }
    });
  state.building = started;
  state.buildingFor = ranking.builtAt;
  return started;
}

async function build(ranking: Ranking): Promise<LeaderboardEntry[]> {
  const rows = ranking.rows.slice(0, MAX_PAGE);
  if (rows.length === 0) return [];

  const addressesLower = rows.map((r) => r.address.toLowerCase());
  const list = sql.join(
    addressesLower.map((a) => sql`${a}`),
    sql`, `,
  );

  // Every address column below is compared as stored, with no LOWER() around
  // it. Addresses are written lowercase (measured on 10 Nov 2026: zero rows in
  // users, runs or hexes differ from their lowercase form) and the list is
  // lowercased above, so wrapping the column only kept Postgres off the
  // index: the users lookups were full scans of the table on every build.
  // A player is one player however many wallets they link: each row's
  // figures add up every wallet of the listed player, as its rank does.
  // `owners` maps each listed (display) address to itself and every wallet
  // sharing its player_id, through player_wallets only (see countriesQ).
  const owners = sql`
    page AS (
      SELECT u.address AS display_address
      FROM users u
      WHERE u.address IN (${list})
    ),
    owners AS (
      SELECT p.display_address, p.display_address AS owner_address
      FROM page p
      UNION
      SELECT p.display_address, pw2.address AS owner_address
      FROM page p
      JOIN player_wallets pw ON pw.address = p.display_address
      JOIN player_wallets pw2 ON pw2.player_id = pw.player_id
    )`;

  const runCountsQ = db.execute(sql`
    WITH ${owners}
    SELECT
      o.display_address AS address,
      COUNT(*)::int AS count
    FROM owners o
    JOIN runs r ON r.user_address = o.owner_address
    GROUP BY o.display_address
  `);

  // Every country the player holds, fullest first. Linked wallets count
  // toward the same player. The list shows three flags; the open row uses the rest.
  //
  // Owners are resolved through player_wallets only: the page's addresses plus
  // every wallet sharing their player_id. Resolving them by scanning all of
  // `users` with a correlated lookup per row made Postgres expect a
  // 224M-row join and sort the whole hexes table (~600 ms, ~1.5 s per request
  // end to end). Addresses are stored lowercase, so the hexes owner index
  // applies without LOWER().
  const countriesQ = db.execute(sql`
    WITH page AS (
      SELECT u.address AS display_address
      FROM users u
      WHERE u.address IN (${list})
    ),
    grp AS (
      SELECT p.display_address, pw.player_id
      FROM page p
      JOIN player_wallets pw ON pw.address = p.display_address
    ),
    owners AS (
      SELECT p.display_address, p.display_address AS owner_address
      FROM page p
      UNION
      SELECT g.display_address, pw2.address AS owner_address
      FROM grp g
      JOIN player_wallets pw2 ON pw2.player_id = g.player_id
    ),
    counts AS (
      SELECT
        o.display_address,
        h.country,
        COUNT(*)::int AS n
      FROM owners o
      JOIN hexes h ON h.owner_address = o.owner_address
      WHERE h.country IS NOT NULL
      GROUP BY o.display_address, h.country
    )
    SELECT display_address AS address, country
    FROM counts
    ORDER BY display_address, n DESC, country ASC
  `);

  // What the badge rules need, per listed player. City count is approximated
  // rather than computed: an exact one costs a pass over the player's hexes
  // and nothing on this page shows it.
  const badgeStatsQ = db.execute(sql`
    WITH ${owners},
    player_stats AS (
      SELECT
        o.display_address,
        -- h3_id is the primary key and a block has one owner, so COUNT(*) is
        -- the same number without the distinct sort (780 ms to 270 ms for
        -- the top-100 page on prod data).
        COUNT(*)::int AS hex_count,
        COUNT(DISTINCT h.country)::int AS country_count
      FROM owners o
      JOIN hexes h ON h.owner_address = o.owner_address
      GROUP BY o.display_address
    ),
    run_stats AS (
      SELECT
        o.display_address,
        COUNT(*)::int AS total_runs,
        MAX(r.hexes_claimed)::int AS best_run_hexes,
        MAX(r.distance_meters)::int AS best_distance,
        SUM(r.distance_meters)::int AS lifetime_distance
      FROM owners o
      JOIN runs r ON r.user_address = o.owner_address
      GROUP BY o.display_address
    ),
    user_stats AS (
      SELECT
        o.display_address,
        SUM(u.conquests)::int AS conquests
      FROM owners o
      JOIN users u ON u.address = o.owner_address
      GROUP BY o.display_address
    )
    SELECT
      ps.display_address AS address,
      COALESCE(ps.hex_count, 0) AS hex_count,
      COALESCE(ps.country_count, 0) AS country_count,
      COALESCE(rs.total_runs, 0) AS total_runs,
      COALESCE(rs.best_run_hexes, 0) AS best_run_hexes,
      COALESCE(rs.best_distance, 0) AS best_distance,
      COALESCE(rs.lifetime_distance, 0) AS lifetime_distance,
      COALESCE(us.conquests, 0) AS conquests
    FROM player_stats ps
    LEFT JOIN run_stats rs ON rs.display_address = ps.display_address
    LEFT JOIN user_stats us ON us.display_address = ps.display_address
  `);

  // Every wallet linked to each top-10 player, so a map can paint all of
  // that player's blocks in their top-10 color, not only the display
  // wallet's. Only the top 10 get it: which wallets belong to one player is
  // private (T&S 2027-01-02), and a shared top-10 color is the one place the
  // game shows it on purpose. Ranks 11 and on get an empty list.
  const colored = sql.join(
    rows.slice(0, LINKED_FOR_TOP).map((r) => sql`${r.address.toLowerCase()}`),
    sql`, `,
  );
  const linkedQ = db.execute(sql`
    SELECT p.address AS display_address, pw2.address AS address
    FROM player_wallets p
    JOIN player_wallets pw2 ON pw2.player_id = p.player_id
    WHERE p.address IN (${colored})
      AND pw2.address <> p.address
  `);

  const [runCountsRaw, countriesRaw, badgeStatsRaw, linkedRaw] =
    await Promise.all([runCountsQ, countriesQ, badgeStatsQ, linkedQ]);

  const linkedMap = new Map<string, string[]>();
  for (const row of linkedRaw as unknown as Array<{
    display_address: string;
    address: string;
  }>) {
    const key = row.display_address.toLowerCase();
    const of = linkedMap.get(key) ?? [];
    of.push(row.address.toLowerCase());
    linkedMap.set(key, of);
  }

  const runCounts = new Map<string, number>();
  for (const row of runCountsRaw as unknown as Array<{
    address: string;
    count: number;
  }>) {
    runCounts.set(row.address.toLowerCase(), row.count);
  }

  const countriesMap = new Map<string, string[]>();
  for (const row of countriesRaw as unknown as Array<{
    address: string;
    country: string;
  }>) {
    const addr = row.address.toLowerCase();
    const of = countriesMap.get(addr) ?? [];
    of.push(row.country);
    countriesMap.set(addr, of);
  }

  type StatsRow = {
    address: string;
    hex_count: number;
    country_count: number;
    total_runs: number;
    best_run_hexes: number;
    best_distance: number;
    lifetime_distance: number;
    conquests: number;
  };

  const badgesMap = new Map<string, { names: string[]; ids: number[] }>();
  for (const row of badgeStatsRaw as unknown as StatsRow[]) {
    const stats: BadgeStats = {
      hexesOwned: row.hex_count,
      totalRuns: row.total_runs,
      bestRunHexes: row.best_run_hexes,
      bestRunDistanceMeters: row.best_distance,
      lifetimeDistanceMeters: row.lifetime_distance,
      cityCount: Math.max(1, Math.floor(row.hex_count / 10)),
      conquests: row.conquests,
      countryCount: row.country_count,
      streak: 0, // A streak costs a query of its own and no badge here shows it.
    };
    const earned = evaluateBadges(stats, "en").filter((b) => b.unlocked);
    badgesMap.set(row.address.toLowerCase(), {
      names: earned.map((b) => b.name),
      ids: earned.map((b) => b.onchainId),
    });
  }

  return rows.map((row) => {
    const addr = row.address.toLowerCase();
    return {
      address: row.address,
      username: row.username,
      hexCount: row.hexCount,
      runCount: runCounts.get(addr) ?? 0,
      countries: countriesMap.get(addr) ?? [],
      badges: badgesMap.get(addr)?.names ?? [],
      badgeIds: badgesMap.get(addr)?.ids ?? [],
      linked: linkedMap.get(addr) ?? [],
    };
  });
}
