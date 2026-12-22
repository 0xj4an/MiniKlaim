import type { Sql } from "postgres";

/**
 * Erase one player from the database, across every wallet linked to them.
 *
 * The Privacy page promises deletion within 7 days of a request. This is the
 * tool behind that promise: scripts/delete-player.ts runs it, as a dry run
 * unless told to execute, and each real run needs the owner's OK.
 *
 * Deleted: the player's runs (routes, times, distances) and their flight
 * snapshots, the blocks they hold (released: the block becomes free, as if
 * never captured, and leaderboards recount on their next refresh), daily
 * hex actions, loss notices where they were either side, link codes, owner
 * key re-key challenges (address and IP), the
 * wallet links, the player row, and the users row (username, owner key,
 * time zone). Players they referred keep playing; the link to them is
 * cleared by the foreign key.
 *
 * Kept, as payment records tied to public onchain transactions: relayer
 * spend (sponsored_mints), challenge entries, and treasure finds. They are
 * reported, not deleted. Onchain tokens (badges, block NFTs, records) cannot
 * be erased by anyone.
 *
 * Refused unless `allowOpen`: a player with an entry in a challenge that is
 * still open, or a treasure prize found and not yet paid. Deleting their
 * runs would drop them out of a draw they paid for, or orphan a prize.
 */

export type DeletionPlan = {
  /** Every address of the player, lowercase. */
  addresses: string[];
  playerId: string | null;
  usernames: string[];
  /** Rows that a real run deletes (or released, for hexes), per table. */
  remove: Record<DeletedTable, number>;
  /** Rows kept as payment records, per table. */
  keep: Record<KeptTable, number>;
  /** Why a real run would be refused. Empty when it may go ahead. */
  blockers: string[];
};

export type DeletedTable =
  | "flight_snapshots"
  | "free_track_completions"
  | "hex_losses"
  | "hex_actions"
  | "hexes"
  | "runs"
  | "league_members"
  | "link_codes"
  | "owner_key_challenges"
  | "player_wallets"
  | "players"
  | "users";

export type KeptTable = "sponsored_mints" | "challenge_entries" | "drop_finds";

export type DeletionResult = {
  plan: DeletionPlan;
  executed: boolean;
  /** Rows actually deleted per table, when executed. */
  deleted: Partial<Record<DeletedTable, number>>;
};

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function isDeletableAddress(raw: string): boolean {
  return EVM_ADDRESS.test(raw.trim());
}

async function resolve(sql: Sql, address: string): Promise<{ addresses: string[]; playerId: string | null }> {
  const lower = address.trim().toLowerCase();
  const [w] = await sql<{ player_id: string }[]>`
    SELECT player_id FROM player_wallets WHERE lower(address) = ${lower} LIMIT 1
  `;
  if (!w) return { addresses: [lower], playerId: null };
  const rows = await sql<{ address: string }[]>`
    SELECT address FROM player_wallets WHERE player_id = ${w.player_id}
  `;
  const set = new Set([lower, ...rows.map((r) => r.address.toLowerCase())]);
  return { addresses: [...set].sort(), playerId: w.player_id };
}

async function count(query: PromiseLike<ReadonlyArray<Record<string, unknown>>>): Promise<number> {
  const [row] = await query;
  return Number(row?.n ?? 0);
}

async function plan(sql: Sql, address: string): Promise<DeletionPlan> {
  const { addresses, playerId } = await resolve(sql, address);
  const a = addresses;
  const usernames = (
    await sql<{ username: string | null }[]>`
      SELECT username FROM users WHERE lower(address) = ANY(${a}) AND username IS NOT NULL
    `
  ).map((r) => r.username as string);

  const remove: Record<DeletedTable, number> = {
    flight_snapshots: await count(sql`SELECT count(*) AS n FROM flight_snapshots
          WHERE run_id IN (SELECT id FROM runs WHERE lower(user_address) = ANY(${a}))`,
    ),
    free_track_completions: await count(
      sql`SELECT count(*) AS n FROM free_track_completions
          WHERE player_key = ANY(${playerId ? [...a, playerId] : a})`,
    ),
    hex_losses: await count(sql`SELECT count(*) AS n FROM hex_losses WHERE lower(victim) = ANY(${a}) OR lower(actor) = ANY(${a})`,
    ),
    hex_actions: await count(sql`SELECT count(*) AS n FROM hex_actions WHERE lower(player_key) = ANY(${a})`),
    hexes: await count(sql`SELECT count(*) AS n FROM hexes WHERE lower(owner_address) = ANY(${a})`),
    runs: await count(sql`SELECT count(*) AS n FROM runs WHERE lower(user_address) = ANY(${a})`),
    // League rows are keyed by the player id, or by the wallet without one.
    league_members: await count(sql`SELECT count(*) AS n FROM league_members
          WHERE member_key = ANY(${playerId ? [...a, playerId] : a})`),
    link_codes: playerId
      ? await count(sql`SELECT count(*) AS n FROM link_codes WHERE player_id = ${playerId}`)
      : 0,
    owner_key_challenges: await count(
      sql`SELECT count(*) AS n FROM owner_key_challenges WHERE lower(address) = ANY(${a})`,
    ),
    player_wallets: playerId
      ? await count(sql`SELECT count(*) AS n FROM player_wallets WHERE player_id = ${playerId}`)
      : 0,
    players: playerId ? 1 : 0,
    users: await count(sql`SELECT count(*) AS n FROM users WHERE lower(address) = ANY(${a})`),
  };

  const keep: Record<KeptTable, number> = {
    sponsored_mints: await count(sql`SELECT count(*) AS n FROM sponsored_mints WHERE lower(user_address) = ANY(${a})`,
    ),
    challenge_entries: await count(sql`SELECT count(*) AS n FROM challenge_entries WHERE lower(player) = ANY(${a})`,
    ),
    drop_finds: await count(sql`SELECT count(*) AS n FROM drop_finds WHERE lower(player) = ANY(${a})`),
  };

  const blockers: string[] = [];
  const open = await sql<{ id: string }[]>`
    SELECT c.id FROM challenge_entries e JOIN challenges c ON c.id = e.challenge_id
    WHERE lower(e.player) = ANY(${a}) AND c.status = 'open'
  `;
  for (const c of open) blockers.push(`entered open challenge ${c.id}`);
  const owed = await count(sql`SELECT count(*) AS n FROM drop_finds
        WHERE lower(player) = ANY(${a}) AND review = 'ok' AND claimed_at IS NULL`,
  );
  if (owed > 0) blockers.push(`${owed} treasure prize(s) found and not yet paid`);

  return { addresses, playerId, usernames, remove, keep, blockers };
}

/**
 * Plan, and with `execute`, carry out the deletion in one transaction. A dry
 * run only reads. A real run with blockers throws unless `allowOpen`.
 */
export async function deletePlayer(
  sql: Sql,
  address: string,
  opts: { execute: boolean; allowOpen?: boolean },
): Promise<DeletionResult> {
  if (!isDeletableAddress(address)) throw new Error(`not a wallet address: ${address}`);
  if (!opts.execute) return { plan: await plan(sql, address), executed: false, deleted: {} };

  return (await sql.begin(async (tx) => {
    const t = tx as unknown as Sql;
    // Lock the player's wallet links so a link redeemed meanwhile cannot add
    // a wallet this run would miss.
    await t`SELECT 1 FROM player_wallets WHERE lower(address) = ${address.trim().toLowerCase()} FOR UPDATE`;
    const p = await plan(t, address);
    if (p.blockers.length > 0 && !opts.allowOpen) {
      throw new Error(`refused: ${p.blockers.join("; ")}`);
    }
    const a = p.addresses;
    const deleted: Partial<Record<DeletedTable, number>> = {};
    deleted.flight_snapshots = (
      await t`DELETE FROM flight_snapshots
              WHERE run_id IN (SELECT id FROM runs WHERE lower(user_address) = ANY(${a}))`
    ).count;
    deleted.free_track_completions = (
      await t`DELETE FROM free_track_completions WHERE player_key = ANY(${p.playerId ? [...a, p.playerId] : a})`
    ).count;
    deleted.hex_losses = (
      await t`DELETE FROM hex_losses WHERE lower(victim) = ANY(${a}) OR lower(actor) = ANY(${a})`
    ).count;
    deleted.hex_actions = (await t`DELETE FROM hex_actions WHERE lower(player_key) = ANY(${a})`).count;
    deleted.hexes = (await t`DELETE FROM hexes WHERE lower(owner_address) = ANY(${a})`).count;
    deleted.runs = (await t`DELETE FROM runs WHERE lower(user_address) = ANY(${a})`).count;
    deleted.league_members = (
      await t`DELETE FROM league_members WHERE member_key = ANY(${p.playerId ? [...a, p.playerId] : a})`
    ).count;
    deleted.owner_key_challenges = (
      await t`DELETE FROM owner_key_challenges WHERE lower(address) = ANY(${a})`
    ).count;
    if (p.playerId) {
      deleted.link_codes = (await t`DELETE FROM link_codes WHERE player_id = ${p.playerId}`).count;
      deleted.player_wallets = (await t`DELETE FROM player_wallets WHERE player_id = ${p.playerId}`).count;
      deleted.players = (await t`DELETE FROM players WHERE id = ${p.playerId}`).count;
    }
    deleted.users = (await t`DELETE FROM users WHERE lower(address) = ANY(${a})`).count;
    return { plan: p, executed: true, deleted };
  })) as DeletionResult;
}
