# Relayer costs

What the relayer pays for, and when. The rules are in `lib/onchain/sponsorRules.ts` and `lib/onchain/sponsorBudget.ts`; production values are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#required-environment-variables).

The relayer is `0x10e72Ba8F90945DeC16f6E451dA4CB2e25DD429b` (old relayer `0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83`). Every call needs the token issued when the run started (`x-run-token`), and every sponsored tx is logged in `sponsored_mints`.

| What | Who pays | Limit |
|---|---|---|
| Recording a run | The relayer, while its balance is at or above `SPONSOR_CLAIMS_FLOOR_CELO` (default 25). Below it, players who can pay record their own (402). | `SPONSOR_DAILY_HEX_CAP` hexes per wallet in 24 hours (default 1000, production 10,000), and `SPONSOR_DAILY_CELO_CAP` CELO a UTC day for everyone (production 25). |
| The hexes past that limit | The player, if they want them recorded now. Otherwise the relayer, about a day later. | The same daily CELO ceiling. |
| Badges | The player. The relayer when they cannot pay. | `SPONSOR_DAILY_BADGE_CAP` a day (default 3), and `SPONSOR_BADGE_DAILY_CELO_CAP` CELO a UTC day (production 5). |
| Block NFTs | The player. The relayer when they cannot pay. | `SPONSOR_DAILY_TOKEN_CAP` a day (default 100). |

"Cannot pay" is read on-chain: no CELO or fee stablecoin balance covers the estimated fee.

`npm run runs:retry-unminted` (every 4 hours) retries relayer failures and records anything still unrecorded a day after its run ended, declined runs included.

When the relayer drops under `RELAYER_LOW_BALANCE_CELO` (default 5) the web service sends a "relayer balance low" error to Sentry, at most every 30 minutes.
