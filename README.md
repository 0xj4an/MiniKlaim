# MiniKlaim

> Cross it. It's yours.

A territory-capture game. Every block of your city you cross - on foot, by bike, in a car, on a plane - becomes yours on a shared map. Built with Next.js, deployed on Celo (and Soneium).

Live: [www.miniklaim.fun](https://www.miniklaim.fun)

## How it works

The world is a grid of hexagons about 20 meters across (H3 resolution 12). When you start a run, the app follows your GPS path, and every free hex you cross is yours at that moment. Any way of moving counts - walk, run, bike, drive, fly - as long as you pick the one you use: each has its own top speed.

Hexes have levels, 1 to 10. Your own pass raises a hex one level, a rival's pass lowers it one, and at level 1 the rival's pass takes it. Each player can act on a hex once a day, and a hex its owner does not visit loses a level every 30 days, never going below 1.

When you finish, the run is recorded on Celo. That is a public record of what you captured, not a condition for owning it. From your profile you can turn hexes into ERC-721 NFTs whenever you like. Today an NFT moves with its hex when a rival's run is recorded.

Beside the map there is a free weekly league of about 30 players of your level, crews of the players you invite, a paid weekly challenge with a prize draw, and a badge for finishing the same missions without paying.

Achievements (First Steps, Mayor, Marathon and many more) are soulbound ERC-1155 badges. The list lives in [`lib/onchain/badgeCatalog.ts`](lib/onchain/badgeCatalog.ts).

Recording a run is paid by the project's relayer, up to 10,000 hexes per player a day in production. Past that the player can pay to record the rest at once, or wait about a day for the relayer to do it. Turning blocks into NFTs is the player's own purchase: the app shows the fee before you sign, offers a batch your balance covers when the whole one does not, and mints up to 100 a day for free when you cannot pay at all. When you do sign a transaction, the fee can be paid in USDm, USDC, or USDT via Celo fee abstraction.

## Documentation

- **[Documentation index](docs/README.md)** - what each document owns, and which one to trust.
- **[Architecture](docs/ARCHITECTURE.md)** - system diagram, layers, cross-cutting concerns.
- **[Contracts](docs/CONTRACTS.md)** - addresses, roles, provenance, upgrade model, fee abstraction.
- **[Contracts workspace](contracts/README.md)** - Foundry setup, build, test, lint.
- **[API](docs/API.md)** - REST endpoint reference.
- **[Local development](docs/LOCAL-DEV.md)** - full setup guide.
- **[Deployment](docs/DEPLOYMENT.md)** - production env vars, contract deploys, relayer funding, rollback.
- **[VPS operations](ops/README.md)** - how production runs: rolling deploys, the scheduled jobs, the proxy in front.
- **[Security](SECURITY.md)** - audit status, threat model, disclosure policy.
- **[Contributing](CONTRIBUTING.md)** - how to submit issues and pull requests.
- **[Code of Conduct](CODE_OF_CONDUCT.md)** - community standards.
- **[Changelog](CHANGELOG.md)** - notable user-facing changes.

## Tech stack

- Next.js 16 (App Router) + React 19 + Tailwind v4 + MapLibre GL
- wagmi + viem, multichain (Celo via MiniPay / Farcaster, Soneium via Startale)
- Postgres via Drizzle ORM
- Solidity 0.8.24, Foundry, OpenZeppelin v5, UUPS proxies (the claim router is intentionally non-upgradeable)
- ERC-8021 attribution tags on every Celo write tx
- Self-hosted on a VPS with Docker Compose: Caddy in front of two app containers (primary and standby) and Postgres with PostGIS + H3. Merges to `main` deploy themselves through [`ops/deploy.sh`](ops/deploy.sh)
- Sentry for errors, PostHog for product analytics

Works with any injected wallet. Auto-connects inside MiniPay and inside Farcaster Mini App hosts (via the official `@farcaster/miniapp-wagmi-connector`) and Startale Soneium accounts.

## Quick setup

```bash
npm install
cd contracts && ./install-deps.sh && cd ..

cp .env.example .env.local
# fill in DATABASE_URL and contract addresses

npm run db:push
npm run db:seed:world  # optional: populate world map with sample territory

npm run dev
```

Contracts:

```bash
cd contracts
forge test
forge build
```

Full setup, including Postgres + PostGIS + H3 extension setup, ngrok for MiniPay testing, and env-var reference: [docs/LOCAL-DEV.md](docs/LOCAL-DEV.md).

## Project layout

```text
app/                Next.js routes (Server + Client Components)
app/api/            Route handlers
contracts/          Foundry workspace (Solidity, tests, deploy scripts)
lib/
  wallet/           Wallet detection + wagmi hooks
  onchain/          Contract clients (viem)
  runs/             Run validation, hex levels, speed limits, streaks
  league/ crew/     Weekly league and crew rules
  help/             What the in-app Help page lists
  db/               Drizzle schema + migrations
  map/              H3 hex helpers, MapLibre config
  i18n*.ts          EN / ES strings
  logger.ts         Project logger (do not use raw console.log)
scripts/            One-off + cron scripts
ops/                Production deploy script and VPS runbook
docs/               Public documentation
.github/            CI, PR + issue templates
```

## Contracts

Two token contracts per chain, live and verified on Celo mainnet and Soneium mainnet:

- `MiniKlaimHexes` - territory record per H3 hex. On Celo a hex becomes an ERC-721 token when its owner mints it (since v2, Oct 2026; every hex settled before then is already a token). Soneium still runs v1, where every recorded hex is a token.
- `MiniKlaimBadges` - ERC-1155 soulbound achievements.

A third, `MiniKlaimClaimRouter`, settles a whole run in one wallet approval and is live on Celo mainnet. `MiniKlaimDrops`, also live on Celo, takes weekly challenge entries and pays prizes. `MiniKlaimRewards` is written and tested but dormant.

Addresses, deploy provenance, roles and the upgrade model live in one place so they cannot drift: **[docs/CONTRACTS.md](docs/CONTRACTS.md)**. Deploying or upgrading anything goes through **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## Status and open work

The game is live and in daily use. What is known to be incomplete, so nobody has to rediscover it:

- **Runs stop recording when the app goes to the background.** Browsers and in-wallet webviews do not deliver GPS to a page you cannot see. The fix is native background location in the wallet; requested from MiniPay in [celo-org/minipay#46](https://github.com/celo-org/minipay/issues/46), with iOS location inside MiniPay in [#44](https://github.com/celo-org/minipay/issues/44).
- **The relayer has a floor.** Below a set balance it stops paying for run claims, players pay their own gas until it is funded again, and an alert fires. `/api/health` reports the balance and whether claims are being sponsored.
- **The server occasionally pauses for one to seven seconds.** Measured, and ruled out so far: our own code blocking, garbage collection, and swap. Still under investigation.
- **`MiniKlaimRewards` is written and tested but not deployed.** See [docs/CONTRACTS.md](docs/CONTRACTS.md).

## Security

**Unaudited software. Use at your own risk.** See [SECURITY.md](SECURITY.md) for the full threat model, in-scope / out-of-scope items, and disclosure policy.

**Do not open public issues for security vulnerabilities.**

## License

[MIT](LICENSE) (c) 2026 0xj4an
