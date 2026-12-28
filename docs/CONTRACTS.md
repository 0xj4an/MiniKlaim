# Contracts

All MiniKlaim smart contracts, their addresses, roles, and upgrade model. For high-level architecture see [ARCHITECTURE.md](ARCHITECTURE.md). For security details see [SECURITY.md](../SECURITY.md).

**Audit status: unaudited. Use at your own risk.**

## Contract catalog

### `MiniKlaimHexes` (ERC-721, upgradeable)

Territory record and optional NFT. Each captured H3 hex (resolution 12, ~20m across) is identified by the raw H3 cell index cast to `uint256`, which is also its `tokenId` when it exists as a token.

**v2 (records by default).** A capture no longer mints a token. Minting cost ~28k gas per hex, so a run over ~700 hexes could not fit one player tx, and MiniPay allows one approval per finished run. Since v2 every capture path records instead (~3k gas per hex): the hexes are counted (`totalCaptures`, `capturesByPlayer`, `uniquePlayers`) and listed once in `HexesRecorded(player, h3Ids)`. A hex that already exists as a token (every v1 mint) moves to the new owner (`HexRecaptured` + `Transfer`) when the recapture is recorded. The router needs no change: it still calls `captureBatch`.

v3 added `mintTokensFor(address player, uint256[] h3Ids)` (`CAPTURER_ROLE`): the same mint paid by the relayer, for players who cannot pay the fee.

Players turn recorded hexes into tokens when they choose, from the profile, with `mintTokens(uint256[] h3Ids, uint256 nonce, uint256 deadline, bytes sig)`, paying the fee themselves. The voucher (EIP-712 `MintTokens`, signed by `CAPTURER_ROLE`) is issued only for hexes the player owns now in the DB, expires after 15 min, and the contract skips any hex that already has a token. Capture counters do not change on mint; `totalTokensMinted` counts these.

The app DB stays the canonical ownership list. `hexes.minted_at` means "settled on-chain" (recorded or minted); `hexes.token_at` marks hexes that exist as tokens.

Non-transferable by players. Up to v3, the contract itself moves ownership when a hex is recaptured by another player; on v4 only a mint moves a token.

Capture paths (all record since v2):
- `capture(address, uint256)` and `captureBatch(address, uint256[])`: `CAPTURER_ROLE` (the relayer, which pays for most runs, and `MiniKlaimClaimRouter` when the player pays with one approval).
- `claimRun(uint256[], uint256 nonce, bytes sig)`: legacy two-tx path, called by the player, gated by an EIP-712 voucher.
- `adminImport(address[], uint256[])`: migration only; still mints tokens.

Roles:
- `DEFAULT_ADMIN_ROLE`: upgrade + role management.
- `CAPTURER_ROLE`: sign vouchers, submit captures.

#### v4 (live since 2026-12-28)

Recording never moves a token. The token of a taken hex stays with its earlier holder until the hex's current owner mints:

- `mintTokens(uint256[] h3Ids, address[] holders, uint256 nonce, uint256 deadline, bytes sig)`: new overload, paid by the player. `holders[i]` is who held the token when the backend signed, `address(0)` for none. A hex with no token is minted, a token with an earlier holder moves to the caller, and a hex whose holder changed since signing is skipped. The voucher is EIP-712 `MintTokensV4(address player,uint256[] h3Ids,address[] holders,uint256 nonce,uint256 deadline)`. It lasts 5 minutes (v2 vouchers last 15), which keeps short the time a late one could pull the token from a player who has just taken the hex back.
- `mintTokensFor(address player, uint256[] h3Ids, address[] holders)` (`CAPTURER_ROLE`): the relayer-paid twin.
- `TokensMoved(player, nonce, count)` is emitted when a mint moved existing tokens. `TokensMinted` counts new tokens only.
- The v2 and v3 entry points stay, so vouchers signed before the upgrade still work. They skip hexes that have a token.

A taken hex whose token is in another wallet can be minted only after its new owner has held it 15 days in a row, counted from the capture (linked wallets are one owner). The server enforces that before signing; the contract does not know about it. A hex with no token has no wait. Neither does one whose token reached the other wallet after its current owner took the hex, which happens when a voucher is used late after a takeback.

In the app, everything that describes v4 is behind `isHexesV4()` (`lib/onchain/hexesV4.ts`): it needs the server setting `HEXES_V4=on` and a contract that answers `MINT_TOKENS_V4_TYPEHASH()`.

Go-live: deploy the app with `HEXES_V4` off, upgrade the proxy, run `scripts/backfill-token-holders.ts`, set `HEXES_V4=on`, and run the backfill a second time right after. With the flag off the app does not record who holds NFTs minted between the first run and the flag. Rollback: `HEXES_V4` off and restart, then the proxy back to v3 (`0xd959e73ce174219a1412633b31927042b7d71729`).

### `MiniKlaimBadges` (ERC-1155, soulbound, upgradeable)

Achievement badges, listed in [`lib/onchain/badgeCatalog.ts`](../lib/onchain/badgeCatalog.ts).

Soulbound: `_update` reverts on any non-mint transfer.

Two mint paths mirroring Hexes:
- `mintBatch(address, uint256[])`: relayer.
- `claimBadges(uint256[], uint256 nonce, bytes sig)`: player with EIP-712 voucher signed by `MINTER_ROLE`.

Roles:
- `DEFAULT_ADMIN_ROLE`: upgrade + role management.
- `MINTER_ROLE`: sign vouchers, submit mints.

### `MiniKlaimRewards` (upgradeable) - DORMANT

USDm reward vault. Ships in the codebase but not deployed. Activation deferred until MiniKlaim is officially listed in MiniPay Stage 2.

When activated: player calls `claimRewards(uint256[] badgeIds, uint256 nonce, bytes sig)` with an EIP-712 voucher signed by `REWARDER_ROLE` (backend). Contract transfers configured USDm amount per badge. One-shot per (player, badge). Pausable.

Roles:
- `DEFAULT_ADMIN_ROLE`: upgrade + fund + configure amounts + pause + emergency withdraw.
- `REWARDER_ROLE`: sign claim vouchers.

### `MiniKlaimDrops` (upgradeable) - LIVE

Treasures hidden in map blocks, paid in an allowlisted ERC-20 (USDT, COPm on Celo mainnet). A drop pays `amount` to each of up to `maxWinners` players, one prize per player. Since v2 it also takes the paid entries of weekly challenges (below), and a challenge payout is a drop like any other.

- `fund(token, amount)`: anyone tops up an allowed token.
- `createDrop(dropId, token, amount, maxWinners, commitment)` (`REWARDER_ROLE`): reserves `amount * maxWinners` in `committed[token]` and reverts when the free balance (`balance - committed`) cannot cover it, so a leaked signing key can at most pay out what open drops already reserve. `commitment = keccak256(abi.encode(dropId, uint64 h3, bytes32 salt))`, so the block is fixed onchain without being public.
- `updateDrop(dropId, amount, maxWinners)` (`REWARDER_ROLE`): changes the prize per winner and the number of winners of an open drop; the reservation follows and any increase must fit the free balance. Prizes already paid are untouched; `maxWinners` cannot go below the winners already paid, and setting it equal closes the drop.
- `claimDropsFor(player, dropIds, nonce, deadline, sig)`: permissionless. Verifies a `ClaimDrops(address player,uint256[] dropIds,uint256 nonce,uint256 deadline)` voucher from `REWARDER_ROLE` and always pays `player`, never `msg.sender`. A drop this player already claimed, or one whose winners are all paid, is skipped instead of reverting. In practice the backend relayer submits it, so the player signs nothing and pays no fee.
- `expireDrop(dropId)` (`REWARDER_ROLE`): closes a drop and releases what its unpaid slots reserve.
- `reveal(dropId, h3, salt)`: after a drop closes, anyone can publish its block and check it never moved.
- `withdraw(token, amount, to)` (`DEFAULT_ADMIN_ROLE`): free balance only. Pausable.

A closed spot is reopened by creating a new drop at the same block (new id and commitment).

Challenge entries (v2, 2026-11-07). MiniPay cannot sign messages, refuses unlimited approvals and caps them at $10, so the player approves this contract once for a bounded amount (10 USDT in the app) and every entry is a tap the relayer turns into one call:
- `setChallenge(challengeId, token, entry, opensAt, closesAt, poolBps)` (`REWARDER_ROLE`): registers a challenge. `challengeId = keccak256(bytes(id))` of the app's text id. Token, fee and split are fixed from the first call on; only the window can move.
- `enterFor(challengeId, player)` (`REWARDER_ROLE`, pausable): pulls exactly `entry` from the player's allowance, once per player, inside the window. `poolBps` of it stays here (tracked in `pooled[challengeId]`, free balance for the payout drop) and the rest goes to `feeRecipient` in the same transaction. Emits `ChallengeEntered` and `ChallengeFeePaid`. With a fee and no recipient it reverts.
- `setFeeRecipient(address)` (`DEFAULT_ADMIN_ROLE`): where the non-pool share goes. Starts as the relayer; can change any time.
- Views: `getChallenge(challengeId)`, `entered(challengeId, player)`, `pooled(challengeId)`, `feeRecipient()`.

Who qualifies and the draw stay offchain and reproducible: entrants whose linked wallets hold every challenge badge when the draw runs, drawn with the hash of the first block at or after the close (`scripts/challenges.ts`). One ticket per player across linked wallets.

Roles, split at `initialize(admin, rewarder, tokens)` so the server key cannot upgrade or withdraw:
- `DEFAULT_ADMIN_ROLE`: upgrade, allowlist, withdraw, pause, roles, fee recipient.
- `REWARDER_ROLE`: create, edit and expire drops, sign claim vouchers, register challenges and relay entries. The backend relayer key.

### `MiniKlaimClaimRouter` (NOT upgradeable)

Settles a finished run in a single transaction, so the player sees one wallet approval instead of two.

MiniPay injects a plain EIP-1193 provider with no EIP-5792 (`wallet_sendCalls`), so there is no wallet-level way to bundle calls. One approval therefore means one transaction, and a run settles across two contracts. `claimRun` and `claimBadges` cannot be wrapped because both bind the recipient to `msg.sender`, so a router calling them would mint to itself. The relayer entry points take the recipient explicitly, so the router holds `CAPTURER_ROLE` on Hexes and `MINTER_ROLE` on Badges and calls `captureBatch(msg.sender, ...)` plus `mintBatch(msg.sender, ...)`. No upgrade to either live contract, no address change.

`claimAll(uint256[] h3Ids, uint256[] badgeIds, uint256 nonce, bytes sig)`: one EIP-712 voucher signed by `VOUCHER_SIGNER_ROLE` authorises both lists. The voucher binds `msg.sender`, so one player's voucher is useless to another, and both id lists are hashed into it so neither can be padded. Either list may be empty, not both.

Deliberately **not** upgradeable, unlike the other three. It is the only contract besides the backend signer key that holds mint authority, so its logic is fixed at deploy time and no admin can repoint it at a different recipient. To retire it, revoke its two roles (that alone disables it) and deploy a replacement. Voucher nonces here are gas hygiene rather than a safety boundary: `_capture` and `_unlock` are both no-ops for something the player already holds, so a replayed voucher mints nothing extra.

Roles:
- `DEFAULT_ADMIN_ROLE`: role management only (no upgrade path exists).
- `VOUCHER_SIGNER_ROLE`: the backend key whose vouchers the router accepts.

Own metrics: `totalClaims`, `uniqueClaimers`. Hexes counts only its own `claimRun` entry point, so combined claims are invisible to `totalClaimRuns`; [`lib/onchain/metrics.ts`](../lib/onchain/metrics.ts) folds the router tally into the reported `claimRuns` so /stats does not undercount.

Client gate: `NEXT_PUBLIC_<CHAIN>_CLAIM_ROUTER_ADDRESS`. Unset means the app falls back to the two-tx `claimRun` + `claimBadges` path, so the code is safe to ship before the deploy.

## Deployed addresses

**Relayer**: `0x10e72Ba8F90945DeC16f6E451dA4CB2e25DD429b` (since 2026-12-05)

**Old relayer / deployer**: `0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83`

The relayer pays to record runs, and for the badges and NFTs of players who cannot pay. Below its floor balance, players who can pay record their own runs. If it runs dry, relayer transactions fail with "The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account" and runs wait unrecorded; players keep their hexes. `/api/health` and `/api/metrics` show the balance. See [DEPLOYMENT.md](DEPLOYMENT.md#funding-the-relayer) for the funding runbook.

The Hexes, Badges and ClaimRouter contracts below were deployed by the old relayer `0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83`. Checked on 2026-09-23 against its full transaction history on both chains: 6 contract creations on Celo and 4 on Soneium. `cast code` returns `0x` for the account on both chains, so it is a plain EOA, not a Safe or a timelock.

### Celo mainnet (chain 42220) - verified on Celoscan

Use the PROXY address in env, dApps, explorers. The implementation address is deployed alongside for the UUPS proxy delegatecall target only.

| Contract | Role | Address | Block | Deployed |
|---|---|---|---|---|
| MiniKlaimHexes | proxy | `0x9945dDEAa9C52c3C4e667B71B698c4e4551F242B` | 69727199 | 2026-06-16 |
| MiniKlaimHexes | implementation (v4, live) | `0x2d4E74617DB22d17AA91CbE1e80039e0410A9746` | 86526116 | 2026-12-28 |
| MiniKlaimHexes | implementation (v3, previous, rollback target) | `0xd959e73ce174219a1412633b31927042b7d71729` | 83008117 | 2026-11-17 |
| MiniKlaimHexes | implementation (v2, retired) | `0xf0250e4f530c38f6eca3c1936fb478a18ee05d7f` | 80613033 | 2026-10-20 |
| MiniKlaimHexes | implementation (v1, retired) | `0x9Ae06a93154b6f54E4Ad44A2664b321AC68554EE` | 69727198 | 2026-06-16 |
| MiniKlaimBadges | proxy | `0x79c5d6365f447d1F707EA6d4bDE5D6A96f181cf7` | 69759385 | 2026-06-17 |
| MiniKlaimBadges | implementation | `0x332D8Aa1B0CA847Fb7B95Ed020eF9600860ae406` | 69759385 | 2026-06-17 |
| MiniKlaimClaimRouter | single (no proxy) | `0x9C3369e1519B03c16C329aCE13dB528eC8Ca8c74` | 78286681 | 2026-09-23 |
| MiniKlaimRewards | proxy | (not deployed) | - | - |
| MiniKlaimDrops | proxy | `0x19cE0B7C48608286A7872147f89F70896D0e67c6` | 81903330 | 2026-11-04 |
| MiniKlaimDrops | implementation (v2, live) | `0xcb115d4af62c98aef9177fe00419f98fc52b8b43` | 82145913 | 2026-11-07 |
| MiniKlaimDrops | implementation (v1, retired) | `0xe6fd4ED159A0eece684c19310Fc3204f99D8a23E` | 81903330 | 2026-11-04 |

Creation transactions:

- Drops implementation: `0xbf3ecf2279ff02458ac05e78b0d97112539b356e9f09b9fd4081f9c191991ded`
- Drops proxy: `0xf0fe6044a2f4844139701c059bcb69d7a1bb66f53e7ce425c72e8861a73f9217`
- Drops v2 implementation: `0xdfd013ff530ff1b44f58f0e773aad7387fa8c37562cf74c116654ac4f1312d85`; upgrade: `0xee0505b22af65ac083d9bc7e015df7aa5a371aa5d34ef1ecb053e0b29c81f146` (block 82145915, 2026-11-07); `setFeeRecipient` to the relayer: `0xf38de79d6e353fdc4262b62d7e56ae331e3142c9faf94341f3819041507dc5d9`; `setChallenge` for `2026-w46-first-badges`: `0x72971af29548cae6f2ae2e94847b8d6ceb0bb57653227d16b6846435d4092d30`
- Hexes proxy: `0xe2a3c853929d23ee74e3f474f62aaecf904c1debf09991a1a24cc6b8fc64eca8`
- Hexes implementation: `0x3afaf852c0baec8004f5be83c438fdce515359caa4a836225c8d461c37456a55`
- Hexes v2 implementation: `0xdf039b4945c7da85eabc3969943b4e080c881ea57fbbbc53fdeda979020228fb`; upgrade: `0x758bec335bf86f16ae325fec35090111728965f3d3579e1054c8e3eb71c8d227` (block 80613040, 2026-10-20T16:29:58Z)
- Hexes v3 implementation (adds `mintTokensFor(player, h3Ids)`, `CAPTURER_ROLE` only): `0x240b3cd254dae1141edc88ca27810831a551e5b6e1a73febedc59ab1e66b0f96`; upgrade: `0x6849ed7611eaef290d1b3b11a142089ded5b332574d3d48953a2a390868f0ad5` (block 83008174, 2026-11-17)
- Hexes v4 implementation (recording moves no NFT; `mintTokens`/`mintTokensFor` with `holders[]`): `0x3c738958286961fdf1d0a4ab747181c9e3b0b3bc08a42e187b117b035488c4a4`; upgrade: `0x0f225bdd5a6013b43fa3f897528b4b8c666c1cdf62a2e4e3f46e89a38e6be3e4` (block 86526120, 2026-12-28). Sent by the relayer; verified on Celoscan. `HEXES_V4` was on in production 2026-12-28 03:08Z-10:52Z, then set off because MiniPay refused the new 5-argument `mintTokens` (selector `0x28ae698e`); since then the app signs v2 vouchers on the v4 contract until MiniPay allows the new method.
- Badges proxy: `0xf839c9bbffbc217cd9c16bc9f32cf3779a377099b6da3d1cb5876d715726ad83`
- Badges implementation: `0x2edc0b150e647d1709fddabf05ef78586737d95b352d3efc83c6f9db21ea5533`
- ClaimRouter: `0x500a52e3ccb2e52efba0afee55d6c935f262c94965a546d7ab6acfbaad665ccf`

Hexes, Badges and the ClaimRouter are verified on both Celoscan and Celo's Blockscout instance. MiniKlaimDrops is not verified yet (pending; MiniPay requires it for its review).

### Soneium mainnet (chain 1868) - verified on Blockscout

| Contract | Role | Address | Block | Deployed |
|---|---|---|---|---|
| MiniKlaimHexes | proxy | `0x4FE122eC088501Be53c5a12E1f0F313eD71AeB4C` | 24267464 | 2026-06-17 |
| MiniKlaimHexes | implementation | `0xF5E2E7467E047e88e73048aE1520Ecf7ecAF19d9` | 24267464 | 2026-06-17 |
| MiniKlaimBadges | proxy | `0xa9ab7390f79B937C9c0a1FDFA1A40C2E145eAbd8` | 24267413 | 2026-06-17 |
| MiniKlaimBadges | implementation | `0xf3C18ECFFEcca156E681cf1Ebfa37cA68c42cb47` | 24267413 | 2026-06-17 |

Creation transactions:

- Hexes proxy: `0x926124df838b00855306005d6227fcbc69926e5a67e121ed7170f8ae45e4b9fb`
- Hexes implementation: `0x197697a4039fa348963fb5224f8e95c3c75f4f09782f44994d6eb5a0dfdfee3e`
- Badges proxy: `0x7b2b361683dd14b5fd1f6381351860f2c290be284ba8969418956eee55ad70ed`
- Badges implementation: `0x6c1592d19c046812507fe6e6d9a568f18f6231582d81978b325a2771b283ec1e`

Two Soneium addresses are byte-identical to the two legacy Celo addresses below. That is the deployer replaying the same nonce sequence on a fresh chain, so CREATE produced the same addresses:

| Address | On Celo | On Soneium |
|---|---|---|
| `0xa9ab7390f79B937C9c0a1FDFA1A40C2E145eAbd8` | legacy MiniKlaimBadges, abandoned | MiniKlaimBadges proxy, **live** |
| `0xf3C18ECFFEcca156E681cf1Ebfa37cA68c42cb47` | legacy MiniKlaimHexes, abandoned | MiniKlaimBadges implementation, **live** |

Different bytecode, different chains, different roles. Confirmed: `totalBadgesMinted()` on `0xa9ab7390f79B937C9c0a1FDFA1A40C2E145eAbd8` reverts on Celo and returns a value on Soneium. Treat this as a copy-paste hazard when editing per-chain config: the wrong address will exist and answer calls instead of failing loudly.

### Legacy Celo contracts (do NOT use, but they are still live)

The first generation on Celo was deployed **without proxies**, as direct non-upgradeable instances. The June 2026 redeploy moved to UUPS proxies and re-minted the ownership into them via `adminImport`, so players did not lose territory. The originals were never destroyed and still hold the tokens minted before the migration.

| Contract | Address | Standard | Block | Deployed | Holders | Transfers |
|---|---|---|---|---|---|---|
| MiniKlaimHexes (legacy) | `0xf3C18ECFFEcca156E681cf1Ebfa37cA68c42cb47` | ERC-721 | 67570693 | 2026-05-22 | 6 | 148 |
| MiniKlaimBadges (legacy) | `0xa9ab7390f79B937C9c0a1FDFA1A40C2E145eAbd8` | ERC-1155 | 67756595 | 2026-05-24 | 10 | 17 |

Creation transactions:

- Hexes (legacy): `0x1b84ec6172f7ca8ab0294d00f88a887ba68bd8990ff6e91939c2472792fae6fb`
- Badges (legacy): `0x04c062797cd2ad051aefca327d66618cdc3834c89ee5e21b78f3d59ff0c7f1d6`

Both are still verified on Celoscan, so those orphaned tokens remain visible in player wallets and on marketplaces. Neither appears in any env var, so the app never reads them.

They predate the on-chain metrics counters: `totalCaptures()`, `uniquePlayers()`, `totalClaimRuns()` and `totalBadgesMinted()` all revert on them, while `name()` still answers. Do not point a dashboard or a metrics reader at these.

### Role and upgrade history

Audited on 2026-09-23 from the full event history of the four proxies live then (`Upgraded` kept up to date since), using the explorers' server-side topic filter (paginating the v2 logs endpoint gives up long before reaching the deploy block on Hexes, which has 13k+ captures):

- **`RoleRevoked`**: none up to that date.
- **`Upgraded`**: 1 per proxy (the initial one), except Celo Hexes, upgraded to v2 on 2026-10-20 (records by default, `mintTokens`) and to v3 on 2026-11-17 (`mintTokensFor`), and Celo Drops, upgraded to v2 on 2026-11-07.
- **`RoleGranted`**, per contract:

| Contract | Grants | To |
|---|---|---|
| Celo Hexes | 3 | `DEFAULT_ADMIN_ROLE` + `CAPTURER_ROLE` to the deployer at deploy; `CAPTURER_ROLE` to the claim router on 2026-09-23 |
| Celo Badges | 3 | `DEFAULT_ADMIN_ROLE` + `MINTER_ROLE` to the deployer at deploy; `MINTER_ROLE` to the claim router on 2026-09-23 |
| Celo ClaimRouter | 2 | `DEFAULT_ADMIN_ROLE` + `VOUCHER_SIGNER_ROLE` to the deployer at deploy |
| Soneium Hexes | 2 | `DEFAULT_ADMIN_ROLE` + `CAPTURER_ROLE` to the deployer at deploy |
| Soneium Badges | 2 | `DEFAULT_ADMIN_ROLE` + `MINTER_ROLE` to the deployer at deploy |

The claim router holds mint authority and nothing else: it has no admin role on either token contract, verified after deploy.

Role-grant transactions for the router, all on 2026-09-23:

- `VOUCHER_SIGNER_ROLE` on the router: `0x342a44bcf21990bdcfc273fe03ea77cf1bf2046096262c266e02df47070bf024`
- `CAPTURER_ROLE` on Hexes: `0x16b6c57c131d9052643d9627f45c5bfaed8420740f904974b5b38e4782c78257`
- `MINTER_ROLE` on Badges: `0x030fb7ac89a85316c8f926c89bbeec90f516268349b149484daa6ccd51961c65`

Re-verify at any time:

```bash
cast call <PROXY> 'hasRole(bytes32,address)(bool)' \
  0x0000000000000000000000000000000000000000000000000000000000000000 \
  0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83 \
  --rpc-url https://forno.celo.org
```

## Attribution

All player-submitted and relayer transactions carry an ERC-8021 attribution suffix appended to calldata via `@celo/attribution-tags`. The code is the tag issued by the Celo Attribution Tag Registry, read from `NEXT_PUBLIC_CELO_ATTRIBUTION_CODE` (kept out of the repo at Celo's request; unset means untagged). Check a tx with the SDK's `verifyTx`. See [`lib/onchain/attribution.ts`](../lib/onchain/attribution.ts).

## Fee abstraction

On Celo, transactions can pay gas in USDm, USDC, or USDT via CIP-64 fee-currency adapters:

| Symbol | Token address | Adapter address |
|---|---|---|
| USDm | `0x765DE816845861e75A25fCA122bb6898B8B1282a` | (self-adapting) |
| USDC | `0xcebA9300f2b948710d2653dD7B07f33A8B32118C` | `0x2F25deB3848C207fc8E0c34035B3Ba7fC157602B` |
| USDT | `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e` | `0x0e2a3e05bc9a16f5292a6170456a710cb89c6f72` |

`pickFeeAdapter(feeCurrencies, balances)` in [`lib/onchain/chains.ts`](../lib/onchain/chains.ts) selects the first adapter for a token the player holds. Falls back to native currency (or the sponsored relayer path) if the player holds none of them.

Soneium does not have Mento fee-currency adapters; players pay gas in the native token there.

## Testing

```bash
cd contracts
forge build
forge test                        # all suites
forge test --match-contract MiniKlaimHexes -vv
forge test --match-contract MiniKlaimRewards --gas-report
```

Current suite: 138 tests in five files (`forge test` is the source of truth).

| File | Tests |
|---|---|
| `MiniKlaimHexes.t.sol` | 39 |
| `MiniKlaimBadges.t.sol` | 17 |
| `MiniKlaimRewards.t.sol` | 21 |
| `MiniKlaimClaimRouter.t.sol` | 18 |
| `MiniKlaimDrops.t.sol` | 43 |

## Deployment

Foundry scripts under `contracts/script/`:

- `DeployHexes.s.sol`
- `DeployBadges.s.sol`
- `DeployRewards.s.sol` (dormant, ready for MiniPay Stage 2)
- `DeployClaimRouter.s.sol` (run on Celo mainnet, 2026-09-23)

The first three read `SERVER_SIGNER_PRIVATE_KEY` from env and deploy the implementation + ERC1967Proxy in a single transaction.

`DeployClaimRouter.s.sol` is different: no proxy, and it additionally performs the three role grants the router needs (`VOUCHER_SIGNER_ROLE` on itself to the signer, `CAPTURER_ROLE` on Hexes and `MINTER_ROLE` on Badges to the router), because a router without them is inert and the grants are easy to forget. It takes the target addresses explicitly via `HEXES_ADDRESS` and `BADGES_ADDRESS`.

See [DEPLOYMENT.md](DEPLOYMENT.md) for the full sequence.

## Upgrading

### Hexes v2 rollout (records by default)

1. Merge and deploy the app. Migration `0013_hex_tokens` adds `hexes.token_at` and marks every settled hex as a token. With `NEXT_PUBLIC_CELO_HEXES_RECORDS` unset nothing changes yet.
2. Celo Sepolia first: `HEXES_PROXY=<sepolia proxy> forge script script/UpgradeHexes.s.sol --rpc-url <sepolia> --broadcast`, set `NEXT_PUBLIC_CELO_SEPOLIA_HEXES_RECORDS=1`, claim a run and mint from the profile.
3. Mainnet: dry-run `HEXES_PROXY=0x9945dDEAa9C52c3C4e667B71B698c4e4551F242B forge script script/UpgradeHexes.s.sol --rpc-url celo` (no `--broadcast`), then broadcast, verify the implementation on Celoscan.
4. Right after the upgrade tx confirms, set `NEXT_PUBLIC_CELO_HEXES_RECORDS=1` and redeploy. Between the two, runs still settle correctly (the old limits are only conservative).
5. Fix the token markers around the switch, with `<T>` the upgrade block time:
   - `UPDATE hexes SET token_at = minted_at WHERE minted_at < '<T>' AND token_at IS NULL;` (settled as v1 tokens after the migration ran; only makes profile counts exact sooner, the mint voucher re-checks `ownerOf` anyway).
   - `UPDATE hexes SET token_at = NULL WHERE token_at >= '<T>';` (recorded under v2 before the flag was on, so the app still marked them as tokens; without this they never show up as mintable).

Rollback: upgrade back to the v1 implementation `0x9Ae06a93154b6f54E4Ad44A2664b321AC68554EE` and unset the flag. Hexes recorded under v2 then have no token; the relayer can mint them with `captureBatch`.

### Drops v2 (challenge entries, 2026-11-07)

`script/UpgradeDrops.s.sol` (`DROPS_PROXY`, `DROPS_CHECK_TOKEN`) upgrades and checks that `committed`, the free balance and the allowlist do not move. v2 takes four storage slots from the gap (44 to 40). After the upgrade: `setFeeRecipient`, then register each challenge (`scripts/challenges.ts register <id> --execute`, or `create --execute`, which registers too). Rollback: upgrade back to `0xe6fd4ED159A0eece684c19310Fc3204f99D8a23E`; entries already taken stay in the contract as free balance.

`MiniKlaimHexes`, `MiniKlaimBadges`, `MiniKlaimRewards` and `MiniKlaimDrops` are UUPS, so an upgrade is a single tx from the `DEFAULT_ADMIN_ROLE` holder. `MiniKlaimClaimRouter` has no upgrade path by design; replacing it means deploying a new one, granting it the two roles and revoking them from the old one.

```solidity
// From a UUPS-aware wallet or foundry script
UUPSUpgradeable(proxy).upgradeToAndCall(newImplementation, "")
```

Storage layout must be preserved. Each contract reserves a `__gap` array for future variables (`uint256[44] __gap` in Hexes since v2 added `totalTokensMinted`, similar in others). When you add a new state variable, reduce the gap by the same slot count.
