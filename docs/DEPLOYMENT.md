# Deployment

How MiniKlaim is deployed to production. Current setup: a self-managed VPS running Docker Compose (two app containers behind Caddy, Postgres, two scheduled jobs), with Celo and Soneium contracts deployed via Foundry. Production moved off Railway in late October 2026; the Railway notes further down are kept for reference and marked as such. How the VPS runs day to day lives in [../ops/README.md](../ops/README.md).

For local dev see [LOCAL-DEV.md](LOCAL-DEV.md).

## Overview

```text
feature branch -> PR into dev -> PR dev into main -> VPS auto-deploy -> ops/deploy.sh
                                                                          |
                         Caddy -> miniklaim (primary) + miniklaim-standby  |
                                  Postgres (PostGIS + H3)  <---------------+
                                  retry-unminted, finalize-orphans jobs
                                                       |
                                                       v
                                          Celo mainnet, Soneium mainnet
```

- **Branch flow**: `main` only accepts pull requests from `dev`, with CI green. Every commit in a PR is also checked for authorship (`.github/check-commit-authors.sh`), so history never has to be rewritten after the fact.
- **Web service (Next.js)**: a job on the VPS polls `main` every five minutes and runs [`ops/deploy.sh`](../ops/deploy.sh) when it moves. That script builds the image, runs migrations, and replaces the standby and then the primary one at a time, draining each first. See [../ops/README.md](../ops/README.md).
- **Postgres**: a container on the same VPS, with PostGIS and H3.
- **Scheduled jobs**: `miniklaim-retry-unminted` and `miniklaim-finalize-orphans`, always-on containers that sleep between runs. Schedule and purpose: [../ops/README.md#the-jobs](../ops/README.md#the-jobs).
- **Contracts**: deployed manually via Foundry scripts. Not auto-deployed.
- **Checking a deploy**: `GET /api/health` reports `build.release` (the commit running), database, signer, relayer balance, and `env.missing`, the required settings that are not set. A deploy is done when `build.release` shows the merged commit.

## Web service

> The service names, commands and "checked against Railway" notes in this section describe the Railway setup before the move to the VPS. The environment variable table still applies: the same variables are set on the VPS containers.

**Railway project**: `MiniKlaim`
**Service**: `web`
**URL**: https://miniklaim.fun (apex) + https://www.miniklaim.fun (www)
**Region**: US West
**Repo**: `0xj4an/MiniKlaim`
**Branch**: `main`

### Required environment variables

Set via Railway UI or `railway variables --service web --set "KEY=VALUE"`:

| Variable | Description | Example |
|---|---|---|
| `DATABASE_URL` | Postgres connection string | `${{postgres.DATABASE_URL}}` (reference) |
| `SERVER_SIGNER_PRIVATE_KEY` | EOA that holds admin + operational roles on all contracts. Same key runs the relayer. **Rotate on suspected compromise.** | `0x...` |
| `SERVER_SIGNER_FALLBACK_PRIVATE_KEY` | Optional. The previous relayer key after a rotation, holding the same roles. A relayer send the primary cannot pay for (no gas, no role) goes out from it instead. | `0x...` |
| `SIGNER_ROTATED_AT` | Optional, ISO time. Challenges created before it keep their deposit wallet, payout top-ups and fee recipient on the fallback address; later ones use the primary. | `2026-12-05T18:00:00Z` |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL for OG images | `https://www.miniklaim.fun` |
| `NEXT_PUBLIC_CELO_HEXES_ADDRESS` | Hexes proxy address on Celo | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_CELO_BADGES_ADDRESS` | Badges proxy address on Celo | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_SONEIUM_HEXES_ADDRESS` | Hexes proxy address on Soneium | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_SONEIUM_BADGES_ADDRESS` | Badges proxy address on Soneium | See [CONTRACTS.md](CONTRACTS.md) |
| `NEXT_PUBLIC_LINK_VERIFIER_ADDRESS` | Destination for the tx-based link-ownership proof. Same account as the deployer/relayer. | See [CONTRACTS.md](CONTRACTS.md#deployed-addresses) |
| `NEXT_PUBLIC_CELO_REWARDS_ADDRESS` | (Optional) MiniKlaimRewards proxy. Leave empty until MiniPay Stage 2 activation. | (unset) |
| `NEXT_PUBLIC_CELO_CLAIM_ROUTER_ADDRESS` | (Optional) MiniKlaimClaimRouter. When set, finishing a run costs one wallet approval instead of two. Unset falls back to the two-tx path. | (unset) |
| `NEXT_PUBLIC_CELO_HEXES_RECORDS` | `1` once the Hexes proxy runs v2 (records captures). Raises the player tx limit from 700 to 8,000 hexes and the relayer chunk from 400 to 4,000, and turns on "mint your blocks" in the profile. Set on `web` and `cron-retry-unminted`. Live on Celo since 2026-10-20. | `1` |
| `NEXT_PUBLIC_CELO_ATTRIBUTION_CODE` | ERC-8021 attribution tag issued by the Celo Attribution Tag Registry (`celo_xxxxxxxx`), appended to every write tx. Build-time: redeploy after changing. Keep it out of the repo. Set on `web` and on the relayer cron services. Empty means untagged. | (from Celo) |
| `NEXT_PUBLIC_SONEIUM_CLAIM_ROUTER_ADDRESS` | Same, for Soneium. | (unset) |
| `NEXT_PUBLIC_POSTHOG_KEY` | PostHog client key (`phc_...`). Public. | `phc_...` |
| `RESEND_API_KEY` | Resend key for the in-app support form (`/api/support` sends to support@ with reply-to set to the player). Unset: the route returns 503 and the form offers the old mailto fallback. | `re_...` |
| `SPONSOR_DAILY_HEX_CAP` | Hexes per wallet per day the relayer will settle when the player can't pay. Code default 200; production 10,000 since 2026-10-23 (long runs of 2,000–4,500 hexes were being capped). Set on `web` and `cron-retry-unminted`. | `10000` |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Sentry error reporting and source-map upload at build. |: |
| `GEOAPIFY_API_KEY` | Place search and walking routes on /run. Unset: those routes answer 503. Listed in `/api/health` `env.missing` when absent. | (from Geoapify) |
| `SPONSOR_CLAIMS_FLOOR_CELO` | Relayer balance below which it stops paying for run claims and players pay their own gas. Code default 25. | `25` |
| `RELAYER_LOW_BALANCE_CELO` | Balance at which the app logs a low-relayer warning. | `25` |
| `ADMIN_SECRET` | Optional. Opens the maintenance routes under `/api/admin`; without it they answer closed. | (unset) |

`ETHERSCAN_API_KEY` is deliberately **not** in that table. No application code reads it; only Foundry does, for contract verification, and Foundry never runs on Railway. It belongs in the local `.env.local` and nowhere else. It was set on the production service until 2026-09-23 and was removed as dead config.

Notes on the live production service, checked against Railway on 2026-10-23:

- The service this doc calls `web` is named **`App`** in the Railway project `MiniKlaim`; the crons are `cron-retry-unminted` and `cron-finalize-orphans`.
- `NEXT_PUBLIC_SITE_URL` is set. The old `NEXT_PUBLIC_MINIKLAIM_*` variables are gone.
- `SERVER_SIGNER_PRIVATE_KEY` holds `DEFAULT_ADMIN_ROLE` on every live contract (Celo Hexes, Badges, ClaimRouter, Drops; Soneium Hexes, Badges) plus every operational role. A leak of this one key gives upgrade control. Rotated on 2026-12-05 (after the 2026-10-21 Railway incident): the primary is now `0x10e72Ba8F90945DeC16f6E451dA4CB2e25DD429b` (with a seed phrase) and the old key `0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83` stays as `SERVER_SIGNER_FALLBACK_PRIVATE_KEY` with the same roles; see [CONTRACTS.md](CONTRACTS.md#deployed-addresses). Still open: move admin to a multisig, leaving the relayers only `CAPTURER_ROLE`, `MINTER_ROLE`, `VOUCHER_SIGNER_ROLE` and `REWARDER_ROLE`, and retire the fallback once nothing depends on it.

### Deploy commands

Manual deploy from local (rare, prefer `git push` triggered):

```bash
railway link --project MiniKlaim --environment production
railway service link web
railway up
```

Watch logs:

```bash
railway logs --service web
```

## Cron services

Two cron services keep the app self-healing:

### `cron-finalize-orphans`

**Command**: `npm run runs:finalize-orphans`
**Schedule**: `0 * * * *` (every hour at :00)
**Purpose**: closes runs stuck without `endedAt` after 6+ hours. Prevents users from getting stuck on a "Continue running" prompt after their app killed mid-run.

**Env vars**:
- `DATABASE_URL` (reference `${{postgres.DATABASE_URL}}`)

### `cron-retry-unminted`

**Command**: `npm run runs:retry-unminted`
**Schedule**: `0 */4 * * *` (every 4 hours, on the hour)
**Purpose**: retries `captureBatch` for runs whose hexes never made it on-chain (client claim failed, sponsor-mint timed out, or the app closed before minting). Idempotent because it only sends hexes with `minted_at IS NULL` (on v2 a resent hex would count twice in the on-chain metrics, never change ownership). A declined signature is not sponsored immediately; if the run is still unminted 15 minutes later, this job mints it. Capped at 20 runs per pass.

This job spends the relayer's CELO. If the relayer is dry it logs the failed chunks and those hexes wait for the next pass. See [Funding the relayer](#funding-the-relayer).

**Backlog, by hand.** Runs the cron does not pick up (capped by the daily allowance, denied because the player could pay, or never reported by the client) stay unsettled. On Hexes v2 settling all of them costs cents, so after a backlog builds up run `npm run runs:settle-backlog` (plan) and then `npm run runs:settle-backlog -- --send` with production env. Declined runs are skipped. First run, 2026-10-20: 34,922 hexes in 303 txs, ~3.5k gas each.

**Env vars**:
- `DATABASE_URL` (reference `${{postgres.DATABASE_URL}}`)
- `SERVER_SIGNER_PRIVATE_KEY` (reference `${{web.SERVER_SIGNER_PRIVATE_KEY}}`)
- `NEXT_PUBLIC_CELO_HEXES_ADDRESS` (reference `${{web.NEXT_PUBLIC_CELO_HEXES_ADDRESS}}`)

### Creating cron services from scratch

If you're standing up a new environment, the CLI does not directly expose `cronSchedule` + `startCommand`. Use the Railway GraphQL API via `railway api`:

```graphql
mutation {
  serviceCreate(input: {
    projectId: "<PROJECT_ID>"
    environmentId: "<ENV_ID>"
    name: "cron-finalize-orphans"
    source: { repo: "0xj4an/MiniKlaim" }
    branch: "main"
  }) { id name }
}
```

Then set the schedule + start command:

```graphql
mutation {
  serviceInstanceUpdate(
    serviceId: "<SERVICE_ID_FROM_ABOVE>"
    environmentId: "<ENV_ID>"
    input: {
      startCommand: "npm run runs:finalize-orphans"
      cronSchedule: "0 * * * *"
    }
  )
}
```

Then set environment variables via `railway variables --service <NAME> --set ...`.

## Contract deployment

Contracts are deployed manually via Foundry, not by Railway. Same deployer EOA on every chain.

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

1. The signer holds `DEFAULT_ADMIN_ROLE` on both target contracts (it does today; it is the deployer).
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

1. Put the router address in `NEXT_PUBLIC_CELO_CLAIM_ROUTER_ADDRESS` on the `web` service.
2. Confirm one run inside MiniPay produces exactly one approval.

To disable the router later, revoke its two roles. That alone makes `claimAll` revert; the client falls back to the two-tx path once the env var is cleared.

### Funding the relayer

The primary relayer `0x10e72Ba8F90945DeC16f6E451dA4CB2e25DD429b` signs vouchers and pays CELO (the fallback `0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83` pays when the primary cannot) when a player cannot pay the network fee, when a claim fails for a reason other than a declined signature, and when `cron-retry-unminted` mints runs still unminted after 15 minutes. A declined signature does not call the relayer in that moment.

The failure when the wallet is empty:

```text
[onchain:hexes] captureBatch failed {
  error: 'The total cost (gas * gas fee + value) of executing this transaction
          exceeds the balance of the account.'
}
```

Keep a CELO balance in the primary for those mints and for contract admin transactions; fund the primary, not the fallback. When the primary runs dry the fallback takes over and the log says `relayer send moved to the fallback key`; when both are dry the cron and the no-balance fallback stop. `/api/health` lists both addresses (`signer.addresses`, primary first) and the primary's balance (`relayer.celo`). Player claims that they confirm do not spend it.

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

`preDeployCommand: npm run db:migrate` in `railway.json` runs Drizzle migrations on every Railway deploy. Idempotent: `CREATE INDEX IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`.

To apply migrations manually against the prod DB (rare):

```bash
DATABASE_URL="$(railway variables --service web --json | jq -r .DATABASE_URL)" \
  npx drizzle-kit migrate
```

Never edit an already-applied migration file. Instead, generate a new one:

```bash
npm run db:generate  # after editing lib/db/schema.ts
# Commits the new file under lib/db/migrations/
```

## Domain configuration

Both `miniklaim.fun` (apex) and `www.miniklaim.fun` (www) serve HTTPS directly from Railway with Let's Encrypt certs. Managed via Namecheap DNS:

- `CNAME @  -> rhpk04bb.up.railway.app` (apex CNAME, provider allows this via ALIAS)
- `CNAME www -> rhpk04bb.up.railway.app`
- `TXT _railway-verify` for domain ownership check

## Rollback

Rollback is a matter of reverting the offending commit and pushing to `main`. Railway auto-deploys the revert.

For a fully-broken deploy, restart from an earlier known-good deployment via the Railway UI (Service > Deployments > [pick past deploy] > Redeploy).

Database migrations are additive-only (CREATE INDEX, CREATE TABLE, ADD COLUMN). No destructive migrations exist. A code revert never needs a schema rollback.
