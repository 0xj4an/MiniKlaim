# Deployment

How MiniKlaim is deployed to production. Current setup: a self-managed VPS running Docker Compose (two app containers behind Caddy, Postgres, three scheduled jobs), with Celo and Soneium contracts deployed via Foundry. How the VPS runs day to day lives in [../ops/README.md](../ops/README.md).

For local dev see [LOCAL-DEV.md](LOCAL-DEV.md).

## Overview

```text
feature branch -> PR into dev -> PR dev into main -> VPS auto-deploy -> ops/deploy.sh
                                                                          |
                         Caddy -> miniklaim (primary) + miniklaim-standby  |
                                  Postgres (PostGIS + H3)  <---------------+
                                  retry-unminted, finalize-orphans,
                                  challenges jobs
                                                       |
                                                       v
                                          Celo mainnet, Soneium mainnet
```

- **Branch flow**: `main` only accepts pull requests from `dev`, with CI green. Every commit in a PR is also checked for authorship (`.github/check-commit-authors.sh`), so history never has to be rewritten after the fact.
- **Web service (Next.js)**: a job on the VPS polls `main` every five minutes and runs [`ops/deploy.sh`](../ops/deploy.sh) when it moves. GitHub Actions builds the image; that script pulls it, runs migrations, and replaces the standby and then the primary one at a time, draining each first. See [../ops/README.md](../ops/README.md).
- **Postgres**: a container on the same VPS, with PostGIS and H3.
- **Scheduled jobs**: `miniklaim-retry-unminted`, `miniklaim-finalize-orphans` and `miniklaim-challenges`, always-on containers that sleep between runs. Schedule and purpose: [../ops/README.md#the-jobs](../ops/README.md#the-jobs).
- **Contracts**: deployed manually via Foundry scripts. Not auto-deployed.
- **Checking a deploy**: `GET /api/health` reports `build.release` (the commit running), database, signer, relayer balance, and `env.missing`, the required settings that are not set. A deploy is done when `build.release` shows the merged commit.

## Web service

**URL**: https://miniklaim.fun and https://www.miniklaim.fun. **Repo**: `0xj4an/MiniKlaim`, branch `main`.

### Required environment variables

Runtime variables live in the env file the VPS containers read. `NEXT_PUBLIC_*` values are inlined when the image is built, so they also have to be set there: see [../ops/README.md](../ops/README.md#build-arguments-the-vps-has-to-pass).

| Variable | Description | Example |
|---|---|---|
| `DATABASE_URL` | Postgres connection string | `postgresql://...` |
| `SERVER_SIGNER_PRIVATE_KEY` | The key the relayer signs vouchers and sends transactions with. **Rotate on suspected compromise.** | `0x...` |
| `SERVER_SIGNER_FALLBACK_PRIVATE_KEY` | Optional. The previous relayer key after a rotation, holding the same roles. A relayer send the primary cannot pay for (no gas, no role) goes out from it instead. | `0x...` |
| `SIGNER_ROTATED_AT` | Optional, ISO time. Challenges created before it keep their deposit wallet, payout top-ups and fee recipient on the fallback address; later ones use the primary. | `2026-12-05T18:00:00Z` |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL for OG images | `https://www.miniklaim.fun` |
| `NEXT_PUBLIC_CELO_HEXES_ADDRESS` | Hexes proxy address on Celo | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_CELO_BADGES_ADDRESS` | Badges proxy address on Celo | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_SONEIUM_HEXES_ADDRESS` | Hexes proxy address on Soneium | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_SONEIUM_BADGES_ADDRESS` | Badges proxy address on Soneium | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_LINK_VERIFIER_ADDRESS` | Destination for the tx-based link-ownership proof. Same account as the deployer/relayer. | See [CONTRACTS.md](CONTRACTS.md#deployed-addresses) |
| `NEXT_PUBLIC_CELO_REWARDS_ADDRESS` | (Optional) MiniKlaimRewards proxy. Leave empty until MiniPay Stage 2 activation. | (unset) |
| `NEXT_PUBLIC_CELO_CLAIM_ROUTER_ADDRESS` | MiniKlaimClaimRouter. When a player pays for a run, it takes one wallet approval instead of two. Unset falls back to the two-tx path. | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_CELO_HEXES_RECORDS` | `1` once the Hexes proxy runs v2 (records captures). Raises the player tx limit from 700 to 8,000 hexes and the relayer chunk from 400 to 4,000, and turns on block NFTs in the profile. Live on Celo since 2026-10-20. | `1` |
| `NEXT_PUBLIC_CELO_ATTRIBUTION_CODE` | ERC-8021 attribution tag issued by the Celo Attribution Tag Registry (`celo_xxxxxxxx`), appended to every write tx. Build-time: redeploy after changing. Keep it out of the repo. Empty means untagged. | (from Celo) |
| `NEXT_PUBLIC_SONEIUM_CLAIM_ROUTER_ADDRESS` | Same, for Soneium. | (unset) |
| `NEXT_PUBLIC_POSTHOG_KEY` | PostHog client key (`phc_...`). Public. | `phc_...` |
| `RESEND_API_KEY` | Resend key for the in-app support form (`/api/support` sends to support@ with reply-to set to the player). Unset: the route returns 503 and the form offers the old mailto fallback. | `re_...` |
| `SPONSOR_DAILY_HEX_CAP` | Hexes per wallet in 24 hours that the relayer records at once. Past it the player pays or waits for the backlog job. Code default 1000; production 10,000 since 2026-10-23. The Help page prints this number. | `10000` |
| `SPONSOR_DAILY_CELO_CAP` | CELO a UTC day the relayer may spend recording runs. Past it runs are deferred to the next UTC midnight. Unset: no ceiling. | `25` |
| `SPONSOR_DAILY_BADGE_CAP` | Badges per wallet a day the relayer pays for when the player cannot. Code default 3. | `3` |
| `SPONSOR_BADGE_DAILY_CELO_CAP` | CELO a UTC day for those badges. Unset: no ceiling. | `5` |
| `SPONSOR_DAILY_TOKEN_CAP` | Block NFTs per wallet a day the relayer pays for when the player cannot. Code default 100. | `100` |
| `HEXES_V4` | `on` once the Hexes v4 upgrade is live on Celo. Turns on the v4 vouchers and texts, only if the contract also answers as v4. Leave unset until then. See [CONTRACTS.md](CONTRACTS.md#v4-written-not-live). | (unset) |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Sentry error reporting and source-map upload at build. | |
| `GEOAPIFY_API_KEY` | Place search and walking routes on /run. Unset: those routes answer 503. Listed in `/api/health` `env.missing` when absent. | (from Geoapify) |
| `SPONSOR_CLAIMS_FLOOR_CELO` | Relayer balance below which it stops paying for run claims and players pay their own gas. Code default 25. | `25` |
| `RELAYER_LOW_BALANCE_CELO` | Balance at which the app reports a low relayer to Sentry. Code default 5. | `50` |
| `ADMIN_SECRET` | Optional. Opens the maintenance routes under `/api/admin`; without it they answer closed. | (unset) |

`ETHERSCAN_API_KEY` is deliberately **not** in that table. No application code reads it; only Foundry does, for contract verification, and Foundry never runs in production. It belongs in the local `.env.local` and nowhere else.

## Scheduled jobs

Schedules and commands are in [../ops/README.md](../ops/README.md#the-jobs). What `runs:retry-unminted` does, every 4 hours:

1. Retries runs marked `sponsor_failed`, where the relayer had agreed to pay and the transaction failed.
2. Records runs offered to a player several times without being recorded, if the player still cannot pay.
3. Records the backlog: any hex of a run that ended 24 hours ago or more, whatever left it unrecorded (over the daily cap, declined, never reported), and runs deferred by the day's CELO ceiling.

It is safe to repeat because it only sends hexes with `minted_at IS NULL`. To clear a backlog by hand, run `npm run runs:settle-backlog` (prints the plan) and then `npm run runs:settle-backlog -- --send`.

## Contract deployment

Contracts are deployed manually via Foundry.

### First-time deploy of a contract

```bash
cd contracts
set -a; source ../.env.local; set +a  # load SERVER_SIGNER_PRIVATE_KEY + ETHERSCAN_API_KEY

# Celo mainnet, with source verification on Celoscan in the same call
forge script script/DeployHexes.s.sol:DeployHexes \
  --rpc-url https://forno.celo.org \
  --broadcast \
  --slow \
  --verify \
  --etherscan-api-key "$ETHERSCAN_API_KEY"
```

Do **not** pass `--verifier-url https://api.celoscan.io/api`. That is Etherscan's V1 API and it now rejects submissions with "You are using a deprecated V1 endpoint". Let Foundry derive the V2 endpoint from the `[etherscan]` block in `foundry.toml` instead.

If `--verify` fails for network reasons rather than payload reasons, the deploy still succeeded; verification is a separate, re-runnable step:

```bash
ARGS=$(cast abi-encode "constructor(address,address,address)" <a> <b> <c>)
forge verify-contract <DEPLOYED_ADDRESS> src/<File>.sol:<Contract> \
  --chain-id 42220 --compiler-version 0.8.28 --num-of-optimizations 200 \
  --constructor-args "$ARGS" --etherscan-api-key "$ETHERSCAN_API_KEY" --watch
```

`forge verify-contract --show-standard-json-input` dumps the exact payload if you need to submit it by hand from another machine.

The console prints the implementation address and the PROXY address. The PROXY goes in the env.

### Deploying MiniKlaimClaimRouter

Different from the other three: no proxy, and the script also performs the three role grants the router needs, because a router without them is inert.

Prerequisites, all worth checking before broadcasting:

1. The signer holds `DEFAULT_ADMIN_ROLE` on both target contracts.
2. The signer has enough native balance. The script's own estimate is the number to trust:

```bash
cd contracts
set -a; source ../.env.local; set +a   # SERVER_SIGNER_PRIVATE_KEY + addresses

# The script takes its targets explicitly. Read them from the env rather than
# pasting literals, so this command cannot drift from the deployed addresses.
export HEXES_ADDRESS="$NEXT_PUBLIC_CELO_HEXES_ADDRESS"
export BADGES_ADDRESS="$NEXT_PUBLIC_CELO_BADGES_ADDRESS"

# Dry run first. Simulates against real mainnet state, so it fails here if
# the signer lacks a role. Prints the gas estimate.
forge script script/DeployClaimRouter.s.sol --rpc-url celo

# Then broadcast
forge script script/DeployClaimRouter.s.sol --rpc-url celo --broadcast --verify
```

If those two variables come back empty, `.env.local` is carrying the legacy `NEXT_PUBLIC_MINIKLAIM_*` names. Canonical values are in [CONTRACTS.md](CONTRACTS.md#deployed-addresses).

Actual cost of the 2026-09-23 Celo mainnet deploy: 1,176,972 gas across four transactions (1,012,334 for the CREATE plus three grants of 51k-57k each), which came to 0.235 CELO at the 200 gwei base fee. Foundry estimated 1,543,437 gas and asked for a 0.62 CELO buffer, so budget the buffer and expect to spend about a third of it. Celo's base fee sits at 200 gwei as a floor, so waiting for a cheaper moment does not help.

After a successful broadcast:

1. Put the router address in `NEXT_PUBLIC_CELO_CLAIM_ROUTER_ADDRESS` (build-time) and deploy.
2. Confirm one run inside MiniPay produces exactly one approval.

To disable the router later, revoke its two roles. That alone makes `claimAll` revert; the client falls back to the two-tx path once the env var is cleared.

### Funding the relayer

The relayer `0x10e72Ba8F90945DeC16f6E451dA4CB2e25DD429b` (old relayer `0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83`) signs vouchers and pays CELO to record players' runs, to mint badges and NFTs for players who cannot pay the fee, and to run the weekly challenge. While its balance is at or above `SPONSOR_CLAIMS_FLOOR_CELO` it records every run within the limits above. Below it, players who can pay record their own.

The failure when the wallet is empty:

```text
[onchain:hexes] captureBatch failed {
  error: 'The total cost (gas * gas fee + value) of executing this transaction
          exceeds the balance of the account.'
}
```

`/api/health` shows the balance, the floor and whether runs are being sponsored; `/api/metrics` exposes the same for alerts. Transactions the player pays for do not spend it.

### Upgrading an existing contract

UUPS upgrade is a single tx from the `DEFAULT_ADMIN_ROLE` holder:

```bash
# 1. Deploy the new implementation
forge create --rpc-url https://forno.celo.org \
  --private-key "$SERVER_SIGNER_PRIVATE_KEY" \
  --verify --etherscan-api-key "$ETHERSCAN_API_KEY" \
  contracts/src/MiniKlaimHexes.sol:MiniKlaimHexes

# 2. Call upgradeToAndCall from the admin
cast send <PROXY_ADDRESS> \
  "upgradeToAndCall(address,bytes)" \
  <NEW_IMPLEMENTATION_ADDRESS> 0x \
  --rpc-url https://forno.celo.org \
  --private-key "$SERVER_SIGNER_PRIVATE_KEY"
```

**Storage layout must be preserved.** See the `__gap` array in each contract; when adding a new state variable, reduce the gap by the same slot count.

## Database migrations

`ops/deploy.sh` runs `npm run db:migrate` before it replaces the containers. To run it by hand, see [../ops/README.md](../ops/README.md#migrations).

Never edit an already-applied migration file. Instead, generate a new one:

```bash
npm run db:generate  # after editing lib/db/schema.ts
# Commits the new file under lib/db/migrations/
```

## Domain configuration

`miniklaim.fun` and `www.miniklaim.fun` point at the VPS, where Caddy serves HTTPS and renews the certificates. The proxy block is in [../ops/README.md](../ops/README.md).

## Rollback

Revert the commit through the normal flow (`dev`, then `main`) and the VPS deploys the revert. To put an earlier image back at once, see [../ops/README.md](../ops/README.md#rolling-back-without-a-build).

Database migrations are additive-only (CREATE INDEX, CREATE TABLE, ADD COLUMN). No destructive migrations exist. A code revert never needs a schema rollback.
