# Architecture

High-level view of how MiniKlaim is put together. For contract details see [CONTRACTS.md](CONTRACTS.md), for endpoints see [API.md](API.md), for deployment see [DEPLOYMENT.md](DEPLOYMENT.md).

## System diagram

```text
+-------------------------------------------+
|  Player device (mobile / desktop)         |
|  MiniPay | Farcaster host | Startale | browser wallet
+---------------------+---------------------+
                      | HTTPS
                      v
+---------------------+---------------------+
|  Next.js 16 App Router (VPS, Caddy)        |
|                                            |
|  app/          UI (Server + Client comps)  |
|  app/api/      Route handlers              |
|  lib/wallet/   Wagmi + viem hooks          |
|  lib/onchain/  Contract clients            |
|  lib/runs/     Run validation + streaks    |
|  lib/db/       Drizzle ORM schema          |
|  lib/map/      H3 hex helpers, MapLibre    |
+---------------------+---------------------+
              |                    |
              | postgres           | RPC (Celo, Soneium)
              v                    v
+-------------+-----+   +----------+-----------+
|  Postgres         |   |  Celo L2 mainnet     |
|  users, runs,     |   |  MiniKlaimHexes      |
|  hexes, players,  |   |  MiniKlaimBadges     |
|  league, crew,    |   |  MiniKlaimClaimRouter|
|  challenges, ...  |   |  MiniKlaimDrops      |
+-------------------+   +----------------------+
                        |  Soneium mainnet     |
                        |  MiniKlaimHexes      |
                        |  MiniKlaimBadges     |
                        +----------------------+
```

## Runtime layers

### Frontend (Next.js App Router)

- Server Components for the LCP path (home tagline, first paint of the map shell).
- Client Components for wallet interactions, MapLibre canvas, live GPS tracking.
- i18n via `lib/i18nDict.ts` (English + Spanish today).
- Wagmi + viem for wallet connection. Auto-connect strategies per host:
  - **MiniPay**: `window.ethereum.isMiniPay === true`, fires `wagmi.connect(injected)`.
  - **Farcaster Mini App**: `@farcaster/miniapp-sdk` detection, `farcasterMiniApp()` connector.
  - **Startale**: `@startale/app-sdk` connector for Soneium smart-account wallets.
  - **Browser**: standard `injected()` connector.
- MapLibre GL renders OpenFreeMap Positron vector tiles (`lib/map/config.ts`) + the H3 hex grid as a live GeoJSON source updated per `watchPosition` callback. CARTO was dropped once it started stamping "API KEY REQUIRED" on its unauthenticated basemap CDN.

### Backend (Next.js API routes)

- All routes are `dynamic: "force-dynamic"` (no ISR).
- Postgres via `drizzle-orm` and `postgres-js`; connection pooled by the driver.
- Server-side signing via viem `privateKeyToAccount(SERVER_SIGNER_PRIVATE_KEY)`. Signs EIP-712 vouchers for `claimAll` (combined, preferred), `claimRun`, `claimBadges`, `claimRewards` (dormant).
- Relayer: the same signer records runs with `captureBatch`, and mints badges (`mintBatch`) and NFTs (`mintTokensFor`) for players who cannot pay the fee. This path spends the relayer's native balance, so it stops working silently when that account runs dry (see [DEPLOYMENT.md](DEPLOYMENT.md#funding-the-relayer)).
- GPS validation module at `lib/runs/validation.ts` acts as the choke point for `/api/runs/[id]/claim`.

### Persistence

- Postgres with two roles: source of truth for real-time UX (hex ownership, run state, streaks) and mirror-of-chain for badge eligibility.
- No PostGIS geometry column; hex identity is the `h3_id` text string (H3 resolution 12, ~20m across).
- Country resolution at capture time via `lib/geo/country.ts` and the `country-iso` package. Populates `hexes.country` (ISO 3166-1 alpha-3).
- 8 btree indices on hot-path columns (see [`lib/db/migrations/0005_clean_proudstar.sql`](../lib/db/migrations/0005_clean_proudstar.sql)).

### On-chain

- Two token contracts per chain, both UUPS-upgradeable: `MiniKlaimHexes` (territory) and `MiniKlaimBadges` (ERC-1155 soulbound achievements).
- Hexes v2 (Celo, since 2026-10-20) records captures instead of minting a token per hex: ~3k gas per hex instead of ~28k, so one player tx carries up to 8,000 hexes. A hex that is already a token moves to whoever recaptures it when that run is recorded; v4, written but not live, ends that (see [CONTRACTS.md](CONTRACTS.md#v4-written-not-live)). Players mint their recorded hexes as ERC-721 tokens from the profile (`mintTokens`, they pay the fee). Gated per chain by `NEXT_PUBLIC_<CHAIN>_HEXES_RECORDS`. `hexes.minted_at` means "settled on-chain"; `hexes.token_at` marks hexes that exist as tokens.
- `MiniKlaimDrops` (Celo) takes weekly challenge entries and pays prizes and treasures.
- `MiniKlaimClaimRouter` settles a finished run in one transaction across both, so the player approves once instead of twice. Not upgradeable by design. Gated on `NEXT_PUBLIC_<CHAIN>_CLAIM_ROUTER_ADDRESS`; unset falls back to the two-tx path.
- Player transactions carry an ERC-8021 attribution suffix (`@celo/attribution-tags`) so the Celo ecosystem can attribute the activity.
- Fee abstraction via CIP-64 on Celo (USDm / USDC / USDT adapters), with `pickFeeAdapter` selecting the first token the player holds.
- See [CONTRACTS.md](CONTRACTS.md) for addresses, roles, and upgrade model.

## Cross-cutting concerns

### Run settlement

A hex belongs to a player in Postgres from the moment they cross it. Recording puts that on-chain afterwards. It is not what makes the hex theirs.

1. `PATCH /api/runs/[id]/finish` closes the run server-side and returns the summary. The UI shows it immediately.
2. `POST /api/runs/[id]/sponsor-mint` records the hexes through the relayer. It pays while its balance is at or above `SPONSOR_CLAIMS_FLOOR_CELO` and the player is within `SPONSOR_DAILY_HEX_CAP` hexes for the last 24 hours.
3. Below the floor, a player who can pay is refused (402) and records the run from their own wallet: `POST /api/runs/[id]/claim-all/voucher` signs one EIP-712 voucher and the client sends a single `claimAll` tx to `MiniKlaimClaimRouter`, with the fee in USDT, USDC or USDm. Past the daily cap (429) the client offers the same paid path, or waiting.
4. Whatever is left is recorded by the `retry-unminted` job, free, once the run is a day old. Over the day's CELO ceiling (`SPONSOR_DAILY_CELO_CAP`) a run is deferred and recorded from the next UTC midnight.
5. Badges are the player's own claim. The relayer pays only when they cannot, up to `SPONSOR_DAILY_BADGE_CAP` a day.
6. Later, from the profile, the player can turn recorded hexes into NFTs: `POST /api/users/[address]/tokens/voucher` signs a 15-minute `MintTokens` voucher for up to 700 hexes they own now, the player sends `mintTokens`, and `/tokens/confirm` reads the receipt. A player who cannot pay gets up to `SPONSOR_DAILY_TOKEN_CAP` a day from the relayer.

Chains without a deployed router fall back to two separate player transactions (`claimRun`, then `claimBadges`), which is the original flow.

Both claim prompts consult `lib/wallet/claimInFlight.ts` before asking for a signature. Neither the server's `hexes.mint_tx_hash` nor an on-chain `heldIds` read can see a claim that is mid-flight, and in MiniPay the wallet drawer opening and closing fires a `window.focus` event that re-triggers detection, so without that registry the player gets asked twice for work they already approved.

### Identity model

- `players` table holds the canonical cross-chain profile (UUID id).
- `player_wallets` table maps `(address, chainId)` to a `playerId`, allowing one player to own many wallets across chains.
- `users` table keys username by address; linked wallets share the username by resolving through the player to whichever linked address has one set.
- Link flow: wallet A generates a short-lived code, wallet B sends an on-chain ownership-proof tx (0-value to a well-known verifier address with `keccak256(code)` as calldata), backend verifies the tx receipt and attaches wallet B to A's player.

### MiniPay constraints (enforced everywhere)

- No `personal_sign` or `eth_signTypedData` (MiniPay does not support message signing). All auth is wallet address only.
- No EIP-5792 (`wallet_sendCalls`). The injected provider is plain EIP-1193, so the wallet cannot bundle calls and one approval means one transaction. Batching several contract calls behind a single approval has to happen in a contract, which is what `MiniKlaimClaimRouter` is for. The only batching MiniPay documents is `useReadContracts`, which is reads.
- Celo is not named in the UI. A coin's name appears only next to an amount to pay. Fee abstraction is USDm / USDC / USDT.
- UI copy avoids `gas`, `crypto`, `wallet address as primary identifier`, `onramp`, `offramp`, and similar jargon.
- Zero-click connect inside MiniPay: `useWallet` auto-fires the connect on `isMiniPay` detection.
- Mobile 360x640 primary viewport.

### Multichain

- `lib/onchain/chains.ts` is the single source of truth for per-chain configuration: contract addresses, RPC, explorer, fee currencies, link-verifier address, rewards address (dormant).
- Every API route accepts a `?chain=<key>` query param, parsed by `parseChainKey`.
- Client-side, `useActiveChainKey` derives the active chain from `useChainId()`, so every UI action targets the right chain.

### Game rules

- **Levels** (`lib/runs/hexStrength.ts`): a hex has level 1 to 10. The owner's pass adds one, a rival's removes one, and a rival's pass at level 1 takes it. One level is lost per 30 days without the owner, never below 1. One action per hex, player and local day (`hex_actions`).
- **Weekly league** (`lib/league/`): Monday to Sunday UTC, groups of about 30 players of similar volume; the top 3 move up a level.
- **Crews** (`lib/crew/`): a player and those they invited. A member counts after playing 3 days in their first 14.
- **Weekly challenge** (`lib/challenges/`, `MiniKlaimDrops`): paid entry, missions, a reproducible draw. The same missions without paying earn a badge (`lib/freeTrack/`).

### Anti-abuse

- GPS sanity guards in `lib/runs/validation.ts`: accuracy 30m (bad GPS captures the wrong hex, UX not anti-cheat) and per-capture distance 10km (bug canary against GPS teleport). Any transport mode is welcome.
- Each declared mode has a top sustained speed (`DECLARED_MAX_KMH` in `lib/runs/moveMode.ts`), measured by the server over 30 seconds or more. While a run is above it, hexes do not count.
- A run declared as a plane captures on the ground only within 5 km of an airport (`lib/runs/airportNear.ts`). In the air it is checked against flight data.
- Client interpolation (`interpolateHexIds` in `lib/map/hex.ts`) walks the segment between GPS pings so hexes are never skipped at speed. The `/api/runs/[id]/claim` endpoint accepts a batch `{ hexes: [...] }` payload so a single fast-movement ping is one HTTP round trip regardless of hex count.

### Attribution

- Every Celo write tx (relayer or player) carries the ERC-8021 attribution suffix via `withAttribution(...)`. The code is the Celo-issued tag in `NEXT_PUBLIC_CELO_ATTRIBUTION_CODE`.

## Deployment

- The web app runs on a self-managed VPS, deployed from `main` by [`ops/deploy.sh`](../ops/deploy.sh): migrations first, then the standby and the primary container replaced one at a time behind Caddy. Details in [../ops/README.md](../ops/README.md).
- Three scheduled jobs run as their own containers: `finalize-orphans` hourly, to close abandoned runs; `retry-unminted` every 4 hours, to record what is still unrecorded; and `challenges:settle` every 5 minutes, to close and pay the weekly challenge. Schedule owner: [../ops/README.md#the-jobs](../ops/README.md#the-jobs).
- Contracts deployed via Foundry scripts (see `contracts/script/`). All chains use the same deployer address.

## What isn't in the code

- **No player balances**: there is nothing to deposit or withdraw. The one payment MiniKlaim takes is the weekly challenge entry: part of it stays in `MiniKlaimDrops` as the prize pool and the rest goes to the project.
- **No off-chain matchmaking or PvP server**: hex ownership is decided at capture time by the claim route, in one Postgres transaction with the row locked.
- **No cross-chain bridging**: hexes captured on Celo stay on Celo; Soneium is a separate world.
- **No off-chain leaderboard**: `/api/leaderboard` reads live from Postgres.
