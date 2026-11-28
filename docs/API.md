# API reference

All API routes live under `app/api/`. Each is a Next.js App Router route handler declared with `dynamic: "force-dynamic"` (no ISR).

For architecture context see [ARCHITECTURE.md](ARCHITECTURE.md).

## Conventions

- **Auth**: wallet address only. No sessions, no cookies for auth, no OAuth. Any endpoint that takes an `[address]` path segment trusts that segment as-is; endpoints that mutate state on the wallet's behalf either verify a wallet-signed EIP-712 voucher or a wallet-signed on-chain transaction (never `personal_sign`; MiniPay does not support it).
- **Chain selection**: most write endpoints accept `?chain=celo` (default) or `?chain=soneium` as a query param. See `parseChainKey` in [`lib/onchain/chains.ts`](../lib/onchain/chains.ts).
- **Content types**: request bodies are JSON. Responses are JSON.
- **Error format**: `{ error: string, detail?: string }` with an appropriate HTTP status. Common: 400 (bad input), 404 (not found), 409 (state conflict), 429 (rate limited), 503 (feature not configured).

## Endpoints

### Runs

| Method + path | Purpose |
|---|---|
| `POST /api/runs` | Start a run for the connected wallet. Body: `{ address }`. Returns `{ id, startedAt, claimToken }`. The client keeps `claimToken` and sends it as `x-run-token` on sponsor and decline calls for that run. |
| `POST /api/runs/[id]/claim` | Add captured hexes to an active run. Two body shapes accepted: (1) legacy single `{ h3, distanceMeters?, accuracy? }`; (2) batch `{ hexes: [{ h3, distanceMeters?, accuracy? }, ...] }` used by the interpolation path (client sends every hex crossed since the previous GPS ping in one round trip). Each hex is validated for accuracy (`> 30m` rejected) and distance canary (`> 10km` rejected). Returns per-hex results in `{ ok, results: [{ h3, alreadyOwned?, rejected? }] }` for batch calls; legacy `{ ok, alreadyOwned }` for singular. Requires the run token from `POST /api/runs` in `x-run-token` (403 without it). |
| `GET /api/runs/[id]/summary` | Public summary of a finished run for its share page `/r/[id]` and share picture: username, blocks, distance (larger of the phone's and the server's), duration, mode, city, country and the blocks it still holds. 404 for a run in progress. |
| `PATCH /api/runs/[id]/finish` | Close a run. No anti-cheat sanity check, game accepts any transport mode. Returns the closed run row. Requires `x-run-token` (403 without it). Only an open run is closed; finishing an ended run again changes nothing and returns it as it stands. |
| `POST /api/runs/[id]/voucher` | Issue an EIP-712 voucher for the player to submit `claimRun` on-chain. Returns `{ tokenIds, nonce, signature, contract, chainId }`. Returns 409 if the run has no captured hexes. |
| `POST /api/runs/[id]/claim-all/voucher` | Issue the single EIP-712 voucher that settles a whole run through `MiniKlaimClaimRouter.claimAll`: this run's hexes plus every earned-but-unheld badge, in one tx and therefore one wallet approval. Returns `{ h3Ids, badgeIds, nonce, signature, contract, chainId }`. Returns 409 when there is nothing to settle, and 503 when no router is deployed for the chain (the client then falls back to the two-tx `claimRun` + `claimBadges` path). |
| `POST /api/runs/[id]/claimed` | Backend hook confirming a settlement tx has landed. Body: `{ txHash }`; `?chain=`. Reads the tx from the chain (waits up to 60 s): it must have succeeded, been sent by the run's player, and be a `claimRun` on Hexes or a `claimAll` on the router. Only the blocks it names that belong to this run are marked. 404 tx not found, 400 not a claim by this player. On a v1 chain the hexes are also marked as tokens (`token_at`). Vouchers only include hexes not yet settled. |
| `POST /api/runs/[id]/sponsor-mint` | Relayer `captureBatch`, decided server-side. Requires the `x-run-token` header. 403 for a wrong token, 402 when the player holds enough CELO or fee stablecoin to pay, 429 when the wallet used its daily allowance (`SPONSOR_DAILY_HEX_CAP`, default 200 hexes), 503 when the relayer fails (the run is marked `sponsor_failed` and the retry cron picks it up). |
| `POST /api/runs/[id]/declined` | The player closed the wallet sheet. Requires `x-run-token`. Marks the run `declined` so nothing pays for it. |

### Users

| Method + path | Purpose |
|---|---|
| `GET /api/users/[address]` | Player profile: username, stats, on-chain state. |
| `POST /api/users/[address]/username` | Set the player's username. A wallet with no name yet may take one without a key; changing an existing name requires the wallet's owner key in `x-owner-key` (403 `proof-needed` without it). |
| `POST /api/users/[address]/owner-key` | Hand this phone the wallet's owner key. Body `{ runs?: [{ runId, token }] }`. Free for a wallet with no key, name or runs; otherwise needs the token of a run started before 2026-11-13 20:00 UTC, which also replaces an old key. 403 `proof-needed` otherwise. See `lib/ownerKeyRules.ts`. |
| `GET /api/users/[address]/stats` | Aggregated stats across all wallets linked to this player. |
| `GET /api/users/[address]/runs` | Recent runs for the player. |
| `GET /api/users/[address]/runs/active` | The currently-open run, or null. |
| `GET /api/users/[address]/runs/pending-claim` | Runs whose hexes have not yet been minted; drives the `/me` pending-claim prompt. |
| `GET /api/users/[address]/badges` | Which badges the player currently qualifies for. |
| `POST /api/users/[address]/badges/voucher` | Issue an EIP-712 voucher for `claimBadges`. |
| `POST /api/users/[address]/badges/sponsor-mint` | Relayer badge mint, decided server-side. Needs `?runId=` of one of the player's runs plus its `x-run-token`. 402 when the player can pay, 429 past `SPONSOR_DAILY_BADGE_CAP` (default 3) badges per day; with more pending it mints up to what is left and returns `remaining`. |
| `POST /api/users/[address]/tokens/sponsor-mint` | Relayer NFT mint (`mintTokensFor`) for a player who cannot pay the fee. Same `?runId=` plus `x-run-token` gate. Up to `SPONSOR_DAILY_TOKEN_CAP` (default 100) NFTs per wallet per day. 402 when the player can pay, 429 past the cap, 503 until the Hexes contract has `mintTokensFor`. |
| `POST /api/users/[address]/rewards/voucher` | (Dormant) EIP-712 voucher for USDm rewards. Returns 503 unless `NEXT_PUBLIC_CELO_REWARDS_ADDRESS` is set, or when the chain cannot say which badges were claimed. A badge claimed by any linked wallet is not offered again. |
| `GET /api/users/[address]/linked` | All wallets linked to this player's identity. |
| `GET /api/users/[address]/tokens` | Blocks of this wallet recorded on-chain without a token vs tokens. `?chain=`. Returns `{ enabled, recorded, tokens, maxPerTx, nextBatch, nextBatchGas }`; `enabled` is false until the chain's Hexes contract records (v2). |
| `POST /api/users/[address]/tokens/voucher` | `MintTokens` voucher for up to 700 recorded blocks this wallet owns. Re-checks `ownerOf` on-chain first and moves a token stuck with a previous owner. 409 nothing to mint or chain not on v2, 503 chain read or signer failed. |
| `POST /api/users/[address]/tokens/confirm` | Body `{ txHash }`. Reads the receipt (must be this wallet's successful `mintTokens`), marks the minted blocks, and moves any block recaptured meanwhile to its current owner. |

### Weekly challenges

| Method + path | Purpose |
|---|---|
| `GET /api/challenges/current` | The challenge open now, or the one closed in the last 7 days. `challenge.missions` lists the conditions counted from the runs of the week (empty when it only asks for badges). With `?address=`: `player.missions` (progress on each, in order; null when it could not be read), `player.previous.drawn` (false between the close and the draw), `player.entered` (any linked wallet), the challenge badges held onchain and earned but unclaimed, and `allowance` and `balance` of the entry token toward `spender` (the drops contract). Also returns `approveAmount`, the one-time approval the card asks for. |
| `POST /api/challenges/[id]/enter` | Tap to enter. Body `{ address }`. The relayer calls `enterFor`, which takes the fee from the allowance and pays the gas; the entry is recorded from the `ChallengeEntered` event. 409 `needs-approval`, `no-funds`, `entered` (any linked wallet), `entries-closed` or `in-flight`; 503 `not-registered` when the challenge is not onchain; 502 on a relay error. |
| `POST /api/challenges/[id]/entries` | Register an entry from a tx hash, body `{ txHash }`. Accepts a `ChallengeEntered` from the drops contract or a legacy exact transfer to `CHALLENGE_DEPOSIT_ADDRESS`. 202 while not mined, 422 when the tx is not an entry. |

### Cross-wallet linking

| Method + path | Purpose |
|---|---|
| `POST /api/link` | Wallet A (already registered) generates a short-lived link code. Body: `{ address }`. Requires A's owner key in `x-owner-key` (403 without it). Returns `{ code }`. |
| `POST /api/link/redeem` | Wallet B claims the code by pointing at an on-chain ownership-proof tx. Body: `{ code, txHash }`. Backend fetches the tx receipt, verifies `tx.to == chain.linkVerifier` and `tx.input starts with keccak256(code)`, then links B to A's player. Returns 202 while the tx is unconfirmed. |

### Content + discovery

| Method + path | Purpose |
|---|---|
| `GET /api/hexes` | All captured hexes (H3 id, owner, username, claimedAt) for the world map. |
| `GET /api/leaderboard` | Global leaderboard. |
| `GET /api/activity` | Recent activity feed. |
| `GET /api/stats` | Basic stats (players, blocks, runs). |
| `GET /api/stats/analytics` | Extended metrics: DAU/WAU/MAU, retention D1/D7/D30, topCountries, on-chain tx windows. |
| `GET /api/profile/[username]` | Public profile lookup by username. |

### On-chain metadata (served for wallets and explorers)

| Method + path | Purpose |
|---|---|
| `GET /api/onchain/badges/[id]` | ERC-1155 metadata JSON for badge `id`. |
| `GET /api/onchain/badges/[id]/image` | SVG art for badge `id` (hexagon medallion). |

### Miscellaneous

| Method + path | Purpose |
|---|---|
| `POST /api/webhook` | External webhook receiver (reserved). |
| `GET /api/health` | Build commit, database, signer, relayer balance and whether claims are sponsored, chains, and `env.missing`. 503 when the database or signer is down. For monitoring. |
| `GET /api/ready` | 200 `{ready:true}`, or 503 while a deploy is draining this container. For the proxy's health check only: touches no database. |

## Rate limits

`middleware.ts` limits every `/api` route per IP and path: 30 requests a minute for writes (`POST /api/runs`, and any `/claim`, `/finish` or `/voucher` route), 60 for everything else, answering 429 with `Retry-After`. `/api/health` and `/api/ready` are exempt, since monitors and the proxy call them on a schedule. Run claims are also checked by the GPS spoof validation module.

## Deprecations

`link.signNote` string and the old `signature`-based `/api/link/redeem` payload were removed on 2026-08-01. The endpoint now expects `{ code, txHash }`.

`NEXT_PUBLIC_MINIKLAIM_HEXES_ADDRESS` and `NEXT_PUBLIC_MINIKLAIM_BADGES_ADDRESS` env-var fallbacks were removed. Use `NEXT_PUBLIC_CELO_HEXES_ADDRESS` and `NEXT_PUBLIC_CELO_BADGES_ADDRESS`.
