import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Runs only against a disposable database with the migrations applied:
// TEST_DATABASE_URL=postgresql://... npx vitest run lib/leaderboardPage
// CI has no database, so it is skipped there.
const url = process.env.TEST_DATABASE_URL;
const client = url ? postgres(url, { prepare: false, max: 2 }) : null;

const wallet = (n: number) =>
  `0x${"e".padStart(35, "0")}${String(n).padStart(5, "0")}`;
const SHOWN = wallet(1); // the wallet the ranking row displays
const OTHER = wallet(2); // a second wallet the same player linked
const LONE = wallet(3); // a player with one wallet
const ALL = [SHOWN, OTHER, LONE];

const getRanking = vi.fn();
vi.mock("@/lib/leaderboardRanking", () => ({ getRanking: () => getRanking() }));

describe.skipIf(!url)("ranking rows count every linked wallet (one player)", () => {
  let player = "";
  async function cleanup() {
    await client!`delete from hexes where owner_address in ${client!(ALL)}`;
    await client!`delete from runs where user_address in ${client!(ALL)}`;
    await client!`delete from player_wallets where address in ${client!(ALL)}`;
    await client!`delete from users where address in ${client!(ALL)}`;
    if (player) await client!`delete from players where id = ${player}`;
  }
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await cleanup();
    await client!`insert into users (address, conquests) values
      (${SHOWN}, 2), (${OTHER}, 3), (${LONE}, 1)`;
    [{ id: player }] = await client!`insert into players default values returning id::text as id`;
    await client!`insert into player_wallets (address, chain_id, player_id) values
      (${SHOWN}, 42220, ${player}), (${OTHER}, 42220, ${player})`;
    const run = (a: string, blocks: number, m: number) =>
      client!`insert into runs (user_address, started_at, ended_at, hexes_claimed, distance_meters)
        values (${a}, now(), now(), ${blocks}, ${m})`;
    await run(SHOWN, 4, 1000);
    await run(OTHER, 9, 3000);
    await run(OTHER, 1, 500);
    await run(LONE, 2, 700);
    const hex = (id: string, a: string, c: string) =>
      client!`insert into hexes (h3_id, owner_address, country) values (${id}, ${a}, ${c})`;
    await hex("lbtest-1", SHOWN, "COL");
    await hex("lbtest-2", OTHER, "NGA");
    await hex("lbtest-3", OTHER, "NGA");
    await hex("lbtest-4", LONE, "KEN");
    getRanking.mockResolvedValue({
      rows: [
        { groupKey: player, rank: 1, address: SHOWN, username: null, hexCount: 3 },
        { groupKey: LONE, rank: 2, address: LONE, username: null, hexCount: 1 },
      ],
      byGroup: new Map(),
      groupOf: new Map(),
      builtAt: Date.now(),
    });
  });
  afterAll(async () => {
    if (client) {
      await cleanup();
      await client.end();
    }
  });

  it("sums runs, countries and badge figures across the player's wallets", async () => {
    const { getLeaderboardTop, clearLeaderboardPageCache } = await import("./leaderboardPage");
    const { evaluateBadges } = await import("@/lib/onchain/badgeCatalog");
    clearLeaderboardPageCache();
    const [row, lone] = await getLeaderboardTop();

    expect(row.address).toBe(SHOWN);
    expect(row.runCount).toBe(3);
    expect(row.countries).toEqual(["NGA", "COL"]);
    expect(row.linked).toEqual([OTHER]);

    // The same badges a single wallet with all of it would earn.
    const expected = evaluateBadges(
      {
        hexesOwned: 3,
        totalRuns: 3,
        bestRunHexes: 9,
        bestRunDistanceMeters: 3000,
        lifetimeDistanceMeters: 4500,
        cityCount: 1,
        conquests: 5,
        countryCount: 2,
        streak: 0,
      },
      "en",
    ).filter((b) => b.unlocked);
    expect(row.badgeIds).toEqual(expected.map((b) => b.onchainId));

    expect(lone.runCount).toBe(1);
    expect(lone.countries).toEqual(["KEN"]);
  });
  it("lists linked wallets only for the top 10, never from rank 11 on", async () => {
    const { getLeaderboardTop, clearLeaderboardPageCache } = await import("./leaderboardPage");
    const filler = Array.from({ length: 10 }, (_, i) => ({
      groupKey: `f${i}`, rank: i + 1, address: wallet(100 + i), username: null, hexCount: 50 - i,
    }));
    getRanking.mockResolvedValueOnce({
      rows: [...filler, { groupKey: player, rank: 11, address: SHOWN, username: null, hexCount: 3 }],
      byGroup: new Map(),
      groupOf: new Map(),
      builtAt: Date.now() + 1,
    });
    clearLeaderboardPageCache();
    const page = await getLeaderboardTop();
    expect(page[10].address).toBe(SHOWN);
    expect(page[10].runCount).toBe(3);
    expect(page[10].linked).toEqual([]);
  });
});
