import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

// --- Linked identity (Phase C) --------------------------------------------
// A `player` is the canonical cross-chain profile. One player owns many
// `player_wallets` (one per address+chain). Username stays in `users` (single
// source of truth, keyed by address); linked wallets share it by resolving
// through the player to the wallet that has a username set.
export const players = pgTable("players", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // The player whose shared link brought this one (lib/referrals.ts), set
  // once before the first run. Attribution only.
  referredByPlayer: uuid("referred_by_player").references((): AnyPgColumn => players.id, {
    // A sharer merged away by wallet linking leaves no dangling id.
    onDelete: "set null",
  }),
  referredAt: timestamp("referred_at", { withTimezone: true }),
  // Where the shared link was opened from (x, wa, fb, other) and when it was
  // clicked, as the client reports it. Null when unknown.
  referredSrc: text("referred_src"),
  referredClickedAt: timestamp("referred_clicked_at", { withTimezone: true }),
  // SHA-256 of a random id the app makes once per phone (lib/installId.ts),
  // last seen on a crew join or crew view. Crews hold a member whose phone is
  // the recruiter's or another member's (lib/crew/rules.ts, same-device).
  installHash: text("install_hash"),
}, (t) => [
  // A crew is read by its recruiter (lib/crew).
  index("players_referred_by_idx").on(t.referredByPlayer),
]);

export const playerWallets = pgTable(
  "player_wallets",
  {
    address: text("address").notNull(),
    chainId: integer("chain_id").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id),
    isPrimary: boolean("is_primary").notNull().default(false),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.address, t.chainId] }),
    // "Every wallet of this player" is asked on almost every request (see
    // addressesForPlayer), and without this it read the whole table each
    // time: about 890 sequential scans an hour, measured 11 Nov 2026.
    index("player_wallets_player_id_idx").on(t.playerId),
  ],
);

// Short-lived codes to link a new wallet to an existing player. Generated from
// an already-connected wallet; redeemed (with a signature) from the new one.
export const linkCodes = pgTable("link_codes", {
  code: text("code").primaryKey(),
  playerId: uuid("player_id")
    .notNull()
    .references(() => players.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const users = pgTable("users", {
  address: text("address").primaryKey(),
  username: text("username").unique(),
  // Lifetime count of hexes captured from a different player (recapture where
  // the prior owner was someone else). Drives the conquest badges.
  conquests: integer("conquests").notNull().default(0),
  // IANA time zone the phone reported when the player last started a run.
  // Streak days are cut at local midnight in this zone (UTC when null).
  timeZone: text("time_zone"),
  // SHA-256 of the per-device owner key (lib/ownerKey.ts). MiniPay cannot
  // sign messages, so this is how a name change or a link code proves it
  // comes from the phone that owns the wallet. Null until issued.
  ownerKeyHash: text("owner_key_hash"),
  ownerKeyAt: timestamp("owner_key_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// One-time challenges for re-keying a wallet by an onchain proof
// (lib/ownerKeyRekey.ts). secretHash is sha256 of a secret the phone keeps
// until it redeems; usedAt is set once, in the same transaction that
// replaces users.owner_key_hash.
export const ownerKeyChallenges = pgTable(
  "owner_key_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    address: text("address").notNull(),
    chainId: integer("chain_id").notNull(),
    secretHash: text("secret_hash").notNull(),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    txHash: text("tx_hash"),
    hadKey: boolean("had_key"),
  },
  (t) => [
    index("owner_key_challenges_address_idx").on(t.address, t.createdAt),
    index("owner_key_challenges_ip_idx").on(t.ip, t.createdAt),
  ],
);

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userAddress: text("user_address")
      .notNull()
      .references(() => users.address),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // Set when the server closed the run for lack of activity
    // (lib/runs/autoClose.ts), never by /finish.
    autoClosedAt: timestamp("auto_closed_at", { withTimezone: true }),
    // Late claims (lib/runs/lateClaims.ts): blocks the phone still had queued
    // when the run ended may land for a while after. lateAllowance is the
    // queue size the phone declared at /finish (null: none declared);
    // lateClaims counts blocks taken late; lateAfterClose those of them that
    // landed after a challenge this run counts for had closed, which the
    // challenge then leaves out. lateRefused counts late blocks refused one
    // by one as crossed outside the run (late-crossing), so a player who
    // keeps sending blocks from outside their runs shows up per wallet.
    lateAllowance: integer("late_allowance"),
    lateClaims: integer("late_claims").notNull().default(0),
    lateAfterClose: integer("late_after_close").notNull().default(0),
    lateRefused: integer("late_refused").notNull().default(0),
    // IANA zone the phone reported when this run started. The streak cuts
    // this run's day in it, so a later trip does not move past days. Null
    // for runs from before 17 Nov 2026 that had no saved zone, and from
    // clients that send none; those use the player's latest zone.
    timeZone: text("time_zone"),
    hexesClaimed: integer("hexes_claimed").notNull().default(0),
    distanceMeters: integer("distance_meters").notNull().default(0),
    // foot, bike, car, or plane. Null when the run is too short to tell.
    moveMode: text("move_mode"),
    // sha256 of the per-run token handed to the client that started the run.
    // Sponsor and decline calls must present it. Null for runs started before
    // the token existed.
    claimTokenHash: text("claim_token_hash"),
    // Why the run is or is not minted: claimed, declined, sponsored,
    // sponsor_denied, sponsor_capped, sponsor_failed. Null until the client
    // reports. The retry cron only picks up sponsor_failed.
    mintStatus: text("mint_status"),
    mintStatusAt: timestamp("mint_status_at", { withTimezone: true }),
    // How many separate visits showed this unminted run in the pending-claim
    // prompt (at most one per OFFER_COOLDOWN). After enough offers a player
    // with no fee balance gets it minted by the relayer.
    pendingOffers: integer("pending_offers").notNull().default(0),
    pendingOfferedAt: timestamp("pending_offered_at", { withTimezone: true }),
    // Movement guard (lib/runs/movementGuard.ts): where the run last captured,
    // when, the server-measured hex path, and how many hexes it refused.
    lastH3: text("last_h3"),
    lastClaimAt: timestamp("last_claim_at", { withTimezone: true }),
    serverDistanceMeters: integer("server_distance_meters").notNull().default(0),
    rejectedHexes: integer("rejected_hexes").notNull().default(0),
    // In-flight check (airborneStep): where and when the speed window
    // starts, and the last decision, which holds until the next measurement.
    airAnchorH3: text("air_anchor_h3"),
    airAnchorAt: timestamp("air_anchor_at", { withTimezone: true }),
    airborne: boolean("airborne").notNull().default(false),
    // Server hex path at the air anchor, and the best sustained (30 s+)
    // speed along the path so far: tells a car in traffic from a bike.
    airAnchorMeters: integer("air_anchor_meters"),
    maxSustainedKmh: integer("max_sustained_kmh"),
    // How the player said they would travel, picked before Start.
    declaredMode: text("declared_mode"),
    // Last decision of the on-foot speed check (tooFastOnFoot). Holds between
    // measurements, like `airborne`.
    footTooFast: boolean("foot_too_fast").notNull().default(false),
    // Hex strength (lib/runs/hexStrength.ts): own blocks this run raised a
    // level, and other players' blocks it lowered without taking them.
    hexesReinforced: integer("hexes_reinforced").notNull().default(0),
    hexesDamaged: integer("hexes_damaged").notNull().default(0),
    // Declared plane run: the aircraft that proved its airborne blocks and
    // how (lib/runs/flightCheck.ts). Null until a proof.
    flightProof: jsonb("flight_proof"),
  },
  (t) => [
    // Per-user run history queries (/me runs list, streak calc).
    index("runs_user_address_started_at_idx").on(
      t.userAddress,
      t.startedAt,
    ),
    // Retention/analytics cohorts by day (DAU/WAU/MAU).
    index("runs_started_at_idx").on(t.startedAt),
    // Auto-finalize orphan scan (WHERE ended_at IS NULL AND started_at < X).
    index("runs_ended_at_idx").on(t.endedAt),
    // Retry cron scan (WHERE mint_status = 'sponsor_failed').
    index("runs_mint_status_idx").on(t.mintStatus),
  ],
);

/**
 * Aircraft seen around a declared plane run while the player was on the
 * ground (lib/runs/flightCheck.ts). Kept 48 h.
 */
export const flightSnapshots = pgTable(
  "flight_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    lat: doublePrecision("lat").notNull(),
    lon: doublePrecision("lon").notNull(),
    source: text("source").notNull(),
    aircraft: jsonb("aircraft").notNull(),
  },
  (t) => [index("flight_snapshots_run_at_idx").on(t.runId, t.at)],
);

export const hexes = pgTable(
  "hexes",
  {
    h3Id: text("h3_id").primaryKey(),
    ownerAddress: text("owner_address")
      .notNull()
      .references(() => users.address),
    claimedAt: timestamp("claimed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    // Set once this hex is settled on-chain (recorded, or minted before v2).
    // Cleared on recapture so the new owner's settlement runs.
    mintedAt: timestamp("minted_at", { withTimezone: true }),
    mintTxHash: text("mint_tx_hash"),
    // Set when the hex exists as an ERC-721 token (every v1 mint, or a v2
    // `mintTokens`). Not cleared on recapture: the token stays on-chain and
    // the next settlement moves it to the new owner. A cache of the chain;
    // the token voucher re-checks `ownerOf` before signing.
    tokenAt: timestamp("token_at", { withTimezone: true }),
    // ISO 3166-1 alpha-3 country of the hex centroid, resolved at capture.
    // Drives the country badges; null when resolution failed or is pending.
    country: text("country"),
    // City name of the hex centroid, resolved at capture. Null when resolution
    // failed, is pending, or the coordinates fall outside a city boundary.
    city: text("city"),
    // Strength, levels 1-10 (lib/runs/hexStrength.ts). The level after the
    // owner's last visit, attacks since then, and that visit's time (the
    // decay clock). Effective level is computed on read; never 0.
    baseStrength: integer("base_strength").notNull().default(1),
    damage: integer("damage").notNull().default(0),
    reinforcedAt: timestamp("reinforced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "hexes_strength_range",
      sql`${t.baseStrength} BETWEEN 1 AND 10 AND ${t.damage} >= 0 AND ${t.damage} < ${t.baseStrength}`,
    ),
    // "hexes owned by X player" queries (badge eligibility, TerritoryMap).
    // Frequent + high cardinality; without this the badge worker scans the
    // whole table per player.
    index("hexes_owner_address_idx").on(t.ownerAddress),
    // "hexes in this run" queries (voucher endpoint, no-balance sponsor mint).
    index("hexes_run_id_idx").on(t.runId),
    // Un-minted queue queries (WHERE minted_at IS NULL, retry worker,
    // /stats On-chain counters).
    index("hexes_minted_at_idx").on(t.mintedAt),
    // "hexes in country X" queries (country badges + per-country leaderboard
    // when we add it). Not partial, despite what this comment said until
    // 29 Oct 2026: migration 0005 creates a plain btree over every row,
    // NULLs included.
    index("hexes_country_idx").on(t.country),
    // A player's geography without touching the heap: /me, the public
    // profile and the leaderboard all group a player's blocks by country
    // and city, and with only `owner_address` indexed each row needed a
    // heap fetch for the other two columns. Covers geo-summary's two
    // GROUP BYs, the leaderboard's country and badge counts, and the
    // per-player city count.
    index("hexes_owner_country_city_idx").on(t.ownerAddress, t.country, t.city),
    // Rate-limit sweep in validateClaim (WHERE run_id = X AND claimed_at > NOW - 60s).
    // Compound with claimedAt for the range scan.
    index("hexes_run_id_claimed_at_idx").on(t.runId, t.claimedAt),
  ],
);

/**
 * One action per block per player per day (hex strength). The insert with
 * ON CONFLICT DO NOTHING is the daily limit. `player_key` is the lowest
 * address of the player, so linked wallets share it. `day` is the acting
 * player's local day. Rows older than a few days are pruned.
 */
export const hexActions = pgTable(
  "hex_actions",
  {
    h3Id: text("h3_id").notNull(),
    playerKey: text("player_key").notNull(),
    day: date("day").notNull(),
    // new, capture, reinforce, attack.
    kind: text("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.h3Id, t.playerKey, t.day] }),
    index("hex_actions_day_idx").on(t.day),
  ],
);

/**
 * One row each time a player loses something to another: a block taken
 * ("capture") or a level knocked off one of theirs ("attack").
 *
 * Nothing else remembers the loser. A capture overwrites `hexes.owner`, an
 * attack only raises `hexes.damage`, and `hex_actions` records who acted,
 * not on whom. So a player whose blocks were taken found out by noticing a
 * smaller number: on 10 Nov 2026 one dropped 97 blocks and a place in the
 * top ten to two players, and nothing told them. The home screen reads
 * this to say who and how many since the last visit.
 *
 * `victim` is the owner's address at the moment of the pass. Rows are
 * pruned after two weeks; this is a notice, not a ledger.
 */
export const hexLosses = pgTable(
  "hex_losses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    victim: text("victim").notNull(),
    actor: text("actor").notNull(),
    h3Id: text("h3_id").notNull(),
    // capture, attack.
    kind: text("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("hex_losses_victim_idx").on(t.victim, t.createdAt),
    // The capture-log reads by actor (B055 companion rule, lib/fairConquests).
    index("hex_losses_actor_idx").on(t.actor, t.createdAt),
  ],
);

/**
 * When a wallet last saw its raid news (B094). The home card asks for the
 * losses since the latest mark of any of the player's wallets, so a loss is
 * told once per player, not once per phone. Written by the client right
 * after the card shows; one row per wallet, only ever moved forward.
 */
export const lossNoticeSeen = pgTable("loss_notice_seen", {
  address: text("address").primaryKey(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
});

/**
 * Guaranteed first capture (B104): the block a player's first run got
 * because it captured none. One row per run. The block itself is a normal
 * `hexes` row and counts in `runs.hexes_claimed`; crews read this table to
 * leave it out of their score (lib/crew/read.ts cleanRunsOf).
 */
export const firstCaptureGrants = pgTable(
  "first_capture_grants",
  {
    runId: uuid("run_id").primaryKey(),
    userAddress: text("user_address").notNull(),
    // Lowest address of the player at grant time (as in hex_actions): unique,
    // so two runs of one player finishing at once get one grant, not two.
    playerKey: text("player_key").notNull().unique(),
    h3Id: text("h3_id").notNull(),
    // start_hex or nearest_free, then the start fix's accuracy: "start_hex:73m".
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // "a grant near this block in the last 7 days" (T&S rule hex_recent).
    index("first_capture_grants_h3_idx").on(t.h3Id, t.createdAt),
  ],
);

/**
 * A relayer tx for a run's blocks that was sent and has no recorded outcome
 * yet (B082). Written the moment the tx is sent, deleted once its receipt is
 * settled (mined: blocks marked and the spend recorded; reverted or dropped:
 * nothing). While a row is here its blocks are in flight: no voucher and no
 * second sponsor tx may send them again, or they would count twice onchain.
 * A deploy that kills the wait leaves the row behind, and the retry job
 * settles it from the receipt.
 */
export const sponsorPendingTxs = pgTable(
  "sponsor_pending_txs",
  {
    txHash: text("tx_hash").primaryKey(),
    runId: uuid("run_id").notNull(),
    userAddress: text("user_address").notNull(),
    chainKey: text("chain_key").notNull(),
    h3Ids: text("h3_ids").array().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sponsor_pending_txs_run_idx").on(t.runId)],
);

/**
 * One row per relayer transaction paid on a player's behalf. Drives the daily
 * per-wallet sponsor cap and makes relayer spend auditable per player.
 */
export const sponsoredMints = pgTable(
  "sponsored_mints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userAddress: text("user_address").notNull(),
    runId: uuid("run_id"),
    // "hexes", "badges", "tokens" (NFT mints) or "backlog".
    kind: text("kind").notNull(),
    count: integer("count").notNull(),
    txHash: text("tx_hash").notNull(),
    // What the tx cost the relayer, in CELO wei (gas used x effective price,
    // plus any L1 fee). Null for rows written before B021 and for badge and
    // NFT mints, which do not wait for the receipt.
    feeWei: numeric("fee_wei", { precision: 78, scale: 0 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("sponsored_mints_user_created_idx").on(t.userAddress, t.createdAt),
    // Today's spend across every player (SPONSOR_DAILY_CELO_CAP).
    index("sponsored_mints_created_idx").on(t.createdAt),
  ],
);

/**
 * Hidden treasures. A drop pays `amount` to each of up to `max_winners`
 * players, one prize per player. `h3` (res 12) and `salt`
 * never leave the server while the drop is open; the contract only holds
 * `commitment = keccak256(abi.encode(dropId, h3 as uint64, salt))`. The onchain
 * dropId is this row's uuid read as a uint256.
 *
 * status: draft (DB only) | active (created onchain, slots left) | found
 * (every slot awarded) | claimed (every slot paid onchain) | expired |
 * cancelled.
 */
export const drops = pgTable(
  "drops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    h3: text("h3").notNull(),
    // Res-8 hint cell (~0.7 km2), public.
    hintH3: text("hint_h3").notNull(),
    // Public spot name shown with the hint (e.g. "Main square").
    label: text("label"),
    // Short public clue that narrows the spot ("by the fountain, north side").
    clue: text("clue"),
    token: text("token").notNull(),
    // Prize per winner, in base units of the token (USDT 6 decimals, COPm 18).
    amount: numeric("amount", { precision: 78, scale: 0 }).notNull(),
    // How many players can win this drop, one prize each.
    maxWinners: integer("max_winners").notNull().default(1),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    salt: text("salt").notNull(),
    commitment: text("commitment").notNull(),
    status: text("status").notNull().default("draft"),
    sponsor: text("sponsor"),
    batch: text("batch"),
    createTx: text("create_tx"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("drops_status_idx").on(t.status),
    index("drops_h3_idx").on(t.h3),
  ],
);

/**
 * A player's pass near a drop, one row per (drop, run). Tracks the dwell
 * window (first and last batch inside the drop block or its ring-1
 * neighbours) and whether the drop block itself was crossed. `review` moves
 * pending -> ok | flagged | rejected | late. The partial unique index is the
 * one-prize-per-player rule: at most one ok find per drop and player; the
 * number of winners is capped under a lock in awardFind.
 */
export const dropFinds = pgTable(
  "drop_finds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dropId: uuid("drop_id")
      .notNull()
      .references(() => drops.id),
    player: text("player").notNull(),
    runId: uuid("run_id").notNull(),
    firstNearAt: timestamp("first_near_at", { withTimezone: true }).notNull(),
    lastNearAt: timestamp("last_near_at", { withTimezone: true }).notNull(),
    nearBatches: integer("near_batches").notNull().default(1),
    crossedAt: timestamp("crossed_at", { withTimezone: true }),
    accuracyM: integer("accuracy_m"),
    review: text("review").notNull().default("pending"),
    reviewReason: text("review_reason"),
    foundAt: timestamp("found_at", { withTimezone: true }),
    nonce: numeric("nonce", { precision: 78, scale: 0 }),
    claimRequestedAt: timestamp("claim_requested_at", { withTimezone: true }),
    claimTx: text("claim_tx"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("drop_finds_drop_run_idx").on(t.dropId, t.runId),
    uniqueIndex("drop_finds_one_prize_idx")
      .on(t.dropId, t.player)
      .where(sql`review = 'ok'`),
    index("drop_finds_player_idx").on(t.player),
  ],
);

export type Drop = typeof drops.$inferSelect;
export type DropFind = typeof dropFinds.$inferSelect;

/**
 * Weekly challenges: players pay a fixed entry (a plain token transfer to the
 * MiniKlaimDrops contract), qualify by holding `badge_ids` onchain at
 * `closes_at`, and `winners` of the qualified entrants are drawn from the hash
 * of `draw_block`, fixed when the challenge is created. The pool is
 * `seed_amount` plus `pool_bps` of the entries; the rest is protocol revenue.
 * Payout is a MiniKlaimDrops drop (`drop_id`) with one slot per winner.
 *
 * status: open | closed (draw done, result written) | paid (payout drop
 * created) | rolled (no qualifier, pool carried into `rolled_into`).
 */
export const challenges = pgTable("challenges", {
  id: text("id").primaryKey(),
  titleEn: text("title_en").notNull(),
  titleEs: text("title_es").notNull(),
  badgeIds: integer("badge_ids").array().notNull(),
  token: text("token").notNull(),
  // Base units of the token.
  entryAmount: numeric("entry_amount", { precision: 78, scale: 0 }).notNull(),
  seedAmount: numeric("seed_amount", { precision: 78, scale: 0 }).notNull(),
  // Pool carried over from a challenge with no qualifier.
  carryAmount: numeric("carry_amount", { precision: 78, scale: 0 }).notNull().default("0"),
  poolBps: integer("pool_bps").notNull().default(8000),
  winners: integer("winners").notNull(),
  opensAt: timestamp("opens_at", { withTimezone: true }).notNull(),
  entryClosesAt: timestamp("entry_closes_at", { withTimezone: true }).notNull(),
  closesAt: timestamp("closes_at", { withTimezone: true }).notNull(),
  drawBlock: bigint("draw_block", { mode: "number" }).notNull(),
  status: text("status").notNull().default("open"),
  dropId: uuid("drop_id"),
  rolledInto: text("rolled_into"),
  result: jsonb("result"),
  // Conditions counted from the runs of the week (lib/challenges/missions). Null: badges only.
  missions: jsonb("missions"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One paid entry per player per challenge, recorded from the transfer onchain. */
export const challengeEntries = pgTable(
  "challenge_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    challengeId: text("challenge_id")
      .notNull()
      .references(() => challenges.id),
    player: text("player").notNull(),
    txHash: text("tx_hash").notNull(),
    amount: numeric("amount", { precision: 78, scale: 0 }).notNull(),
    blockNumber: bigint("block_number", { mode: "number" }).notNull(),
    enteredAt: timestamp("entered_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("challenge_entries_tx_idx").on(t.txHash),
    uniqueIndex("challenge_entries_player_idx").on(t.challengeId, t.player),
  ],
);

export type Challenge = typeof challenges.$inferSelect;
export type ChallengeEntry = typeof challengeEntries.$inferSelect;

/**
 * B060 free weekly track: one row per challenge week built after its close
 * (lib/freeTrack/store.ts). Completions count for badges 95-99 only once
 * `reviewed_at` is set by scripts/free-track.ts review, after Trust and
 * Safety signed the week off.
 */
export const freeTrackWeeks = pgTable("free_track_weeks", {
  challengeId: text("challenge_id")
    .primaryKey()
    .references(() => challenges.id),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
  completers: integer("completers").notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
});

/**
 * Who finished a free week: the player id when linked, else the wallet.
 * `excluded` is set at review for a player Trust and Safety left out.
 */
export const freeTrackCompletions = pgTable(
  "free_track_completions",
  {
    challengeId: text("challenge_id")
      .notNull()
      .references(() => freeTrackWeeks.challengeId),
    playerKey: text("player_key").notNull(),
    wallets: text("wallets").array().notNull(),
    excluded: boolean("excluded").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.challengeId, t.playerKey] }),
    index("free_track_completions_player_idx").on(t.playerKey),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Run = typeof runs.$inferSelect;
export type NewRun = typeof runs.$inferInsert;
export type Hex = typeof hexes.$inferSelect;
export type NewHex = typeof hexes.$inferInsert;
export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
export type PlayerWallet = typeof playerWallets.$inferSelect;
export type NewPlayerWallet = typeof playerWallets.$inferInsert;

// --- Weekly leagues (B066) --------------------------------------------------
// Every Monday 00:00Z the players who ran in the last 4 weeks are ranked by
// blocks and cut into groups of about 30 (lib/league/rules.ts). A member is a
// linked-wallet player, keyed by its player id, or by the wallet address for
// a wallet that has no player row yet (most runners never needed one).
export const leagueWeeks = pgTable("league_weeks", {
  weekStart: date("week_start").primaryKey(),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
  singleLeague: boolean("single_league").notNull().default(false),
  // Set when the week's final ranks were written (at the next Monday build).
  closedAt: timestamp("closed_at", { withTimezone: true }),
  // Set by scripts/league-review.ts once Trust and Safety signed the week's
  // podiums off (Monday mark). Podiums count for badges only after it.
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
});

export const leagueGroups = pgTable(
  "league_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    weekStart: date("week_start")
      .notNull()
      .references(() => leagueWeeks.weekStart, { onDelete: "cascade" }),
    // diamond, gold, silver, bronze, novice, or single (fewer than 40 players).
    level: text("level").notNull(),
    // 0 for the top level; novice groups are below bronze.
    levelRank: integer("level_rank").notNull(),
    // 1, 2, ... within the level ("Silver 2").
    idx: integer("idx").notNull(),
    // Order of the group from the top of the week, 0 first.
    position: integer("position").notNull(),
  },
  (t) => [
    uniqueIndex("league_groups_week_level_idx").on(t.weekStart, t.level, t.idx),
  ],
);

export const leagueMembers = pgTable(
  "league_members",
  {
    weekStart: date("week_start")
      .notNull()
      .references(() => leagueWeeks.weekStart, { onDelete: "cascade" }),
    // Player id, or the wallet address for a wallet with no player row.
    memberKey: text("member_key").notNull(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => leagueGroups.id, { onDelete: "cascade" }),
    // Blocks in the 4 weeks before the week, as used for the cut. Null for
    // players who joined a novice group mid-week.
    volume: integer("volume"),
    // The level last week's podium finished in, when it moved this player up.
    promotedFrom: text("promoted_from"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    // Written when the week closes. finalRank is null for a member with no
    // run that week.
    finalRank: integer("final_rank"),
    score: integer("score"),
    daysPlayed: integer("days_played"),
    reachedAt: timestamp("reached_at", { withTimezone: true }),
    // A podium T&S held at the review: it still ranks and moves up, but does
    // not count for a badge until the owner decides.
    badgeHeld: boolean("badge_held").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.weekStart, t.memberKey] }),
    index("league_members_group_idx").on(t.groupId),
    index("league_members_key_idx").on(t.memberKey),
  ],
);

// Crew v1 (B016): one row per closed week, written by scripts/crew-week.ts.
// The public "Top crews" board shows the last week with reviewed_at set
// (scripts/crew-review.ts, after Trust and Safety's sign-off).
export const crewWeeks = pgTable("crew_weeks", {
  weekStart: date("week_start").primaryKey(),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
});

// Each crew's frozen figures for a closed week (lib/crew/rules.ts). Held
// crews are kept with their reasons for the review and never shown.
export const crewWeekly = pgTable(
  "crew_weekly",
  {
    weekStart: date("week_start")
      .notNull()
      .references(() => crewWeeks.weekStart, { onDelete: "cascade" }),
    recruiterPlayer: uuid("recruiter_player")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    score: integer("score").notNull(),
    size: integer("size").notNull(),
    counted: integer("counted").notNull(),
    held: boolean("held").notNull().default(false),
    holdReasons: text("hold_reasons").array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [
    primaryKey({ columns: [t.weekStart, t.recruiterPlayer] }),
    index("crew_weekly_week_score_idx").on(t.weekStart, t.score),
  ],
);

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

// Rendered block NFT images (B106b), so a deploy or a restart does not start
// every indexer fetch cold. One row per block and art version, written only
// once the block has its city (the card is immutable from then on). No
// foreign key to hexes: nothing here must lock or wait on that table.
export const hexArt = pgTable(
  "hex_art",
  {
    h3Id: text("h3_id").notNull(),
    version: integer("version").notNull(),
    // The place the PNG shows, so a card rendered before a place changed is
    // not served for the new one.
    city: text("city"),
    country: text("country"),
    png: bytea("png").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.h3Id, t.version] })],
);

/**
 * Blocks held per ranking group (a player's linked wallets, or a lone
 * wallet), rebuilt whole by the settle loop on each pass (lib/rankSnapshot).
 * The profile's rank reads it with one small query instead of aggregating
 * every block in the game on the request (1.3 s idle at 1.16M blocks,
 * 3 s under load on 12-24). Only groups that hold a block.
 */
export const rankSnapshot = pgTable("rank_snapshot", {
  groupKey: text("group_key").primaryKey(),
  hexCount: integer("hex_count").notNull(),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull(),
});

/**
 * Site-wide figures built by the settle loop, one row per key, so the app
 * does not run the aggregates itself. Key "analytics" is the /stats payload
 * (lib/stats/analytics: writeAnalyticsSnapshot, readAnalyticsSnapshot),
 * rebuilt every 15 minutes. The app builds live only when the row is missing.
 */
export const statsSnapshot = pgTable("stats_snapshot", {
  key: text("key").primaryKey(),
  payload: jsonb("payload").notNull(),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull(),
});

/**
 * Who holds each block NFT on-chain (Celo, the only chain whose Hexes
 * contract records). From Hexes v4 a recapture moves no token: the NFT stays
 * in the old owner's wallet until the new owner converts the block, so the
 * game owner (hexes.owner_address) and the token holder can differ. Written
 * by every mint/move the app sees (tokens/confirm, tokens/sponsor-mint) and
 * filled once by scripts/backfill-token-holders.ts. A cache of ownerOf: the
 * voucher routes read the chain again before signing.
 */
export const hexTokenHolders = pgTable(
  "hex_token_holders",
  {
    h3Id: text("h3_id").primaryKey(),
    holder: text("holder").notNull(),
    // When this holder got the token (or when the app first saw it there).
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  // The /me line "NFTs in your wallet of blocks you lost" reads by holder.
  (t) => [index("hex_token_holders_holder_idx").on(t.holder)],
);

/**
 * Runs Trust and Safety put on hold (B073). A held run's unminted blocks are
 * not paid for by the relayer: the backlog pass and the retry cron skip it,
 * and a sponsored claim answers "deferred" without sending a tx. The blocks
 * stay the player's in the game, and the player can still pay their own
 * claim (pending-claim lists the run, with no autoMintAt). Written only by
 * scripts/run-hold.ts; releasing a run deletes its row, and the next backlog
 * pass settles it as usual.
 */
export const runHolds = pgTable("run_holds", {
  // No foreign key, like the other tables: the migration stays a new empty
  // table and never locks runs.
  runId: uuid("run_id").primaryKey(),
  // Short case note or report path. Never a wallet or a player's name.
  reason: text("reason").notNull(),
  heldBy: text("held_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
