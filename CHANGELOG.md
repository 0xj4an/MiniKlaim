# Changelog

All notable user-facing changes to MiniKlaim. Format loosely based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); the project does not use SemVer tags today, so entries are dated instead.

## 2026-12-27

### Changed

- **Help is rewritten.** Every answer opens on a tap, and it now explains block levels, the speed limits, planes, what is free and what is not, the daily limit, NFTs, badges, the league, the weekly challenge and crews. The daily limits it prints are the ones the server applies. The welcome screen and the support answers say the same.
- **Past the free daily limit, a player can record the rest now.** The card shows the price, or they can wait and it is recorded free later.
- **Run notices take one line** and open on a tap.

## 2026-12-26

### Changed

- **A run declared as a plane captures on the ground only within 5 km of an airport.** In the air nothing changes. The run screen says so.

### Added

- **Invite to your crew from home**, with one share flow everywhere.

### Fixed

- **The support form shows which topic is missing** when you tap Send.

## 2026-12-25

### Fixed

- **New players who arrive with an invite link are saved to the crew that invited them.**
- **The run map downloads one area at a time**, so a slow connection is not flooded.

## 2026-12-21

### Changed

- **A challenge prize can be claimed on the challenge card before the next challenge opens.** While the closed challenge was still the one on the card, a winner was told to claim in the profile. The card now has the claim button right there, and says where the prize stands afterwards. The claim in the profile works as before.

## 2026-12-05

### Fixed

- **A badge is minted once, on one chain.** A player with a Celo wallet and a Soneium wallet linked could claim the same badge on both, because each chain only checked its own Badges contract. Every badge mint (your own claim, the combined run claim and the free sponsored mint) now leaves out badges you already hold on any linked wallet on any chain, and the run summary no longer offers them. If another chain cannot be read at that moment, the badge waits for a later claim instead of risking a duplicate; the run's blocks still settle.

## 2026-11-28

### Added

- **Weekly challenges can ask for missions done during the week**, beside the badges: a number of runs of a minimum size, one big run, days played, or blocks added up. The card shows each one with its progress. Runs count from the moment the challenge opens, and blocks captured or reinforced both count.

### Changed

- **The weekly challenge closes on its own.** About a minute after the close the draw has run, the prizes become claimable from the card and the next challenge is already open. Until now each of those steps was run by hand.

- **Last week's result is not offered before the draw has run.** For the few minutes between the close and the draw the card says the draw is coming, where it used to offer a chest with nothing in it.

### Fixed

- **The draw stops when a badge cannot be read**, and tries again, where a failed read used to count as holding no badge.

## 2026-11-26

### Changed

- **Minting NFTs says what happened, and checks your balance before asking you to sign.** After a run, tapping Mint with too little in the wallet asked for two signatures (one per fee currency), both failed, and the screen went back to "Mint" without a word. The run summary now compares your balance with the quoted fee first: if it does not cover the batch it says so and offers the batch it does cover. Whatever happens, it says the result (minted, not enough for the fee, refused, error). The profile also says when a paid mint was refused, instead of silently switching its button to the free offer.

- **Deploys should no longer cut off a request in flight.** Each container is now taken out of rotation a few seconds before it is replaced. To be confirmed on the next deploys.

### Fixed

- **A walking route the map provider cannot draw reads as "no route", not as a server error.** A 160 km walk, or a point in the sea, used to come back as a 502.

- **The world map is rebuilt from what changed, not from the whole table.** The server used to re-read every captured block (over 640,000) every 15 minutes in each container. It now keeps them in memory and reads only the new captures, with a full read at startup and every six hours.

## 2026-11-24

### Changed

- **The used-block hint says when a block counts again.** Blocks you already captured today count again tomorrow; the hint now says so, and repeat captures fell from 61% to 50% of runs in the first day.

- **The weekly challenge shows how many entrants qualify**, and reminds an entrant who has not earned every badge yet.

## 2026-11-17 to 2026-11-23

### Added

- **A new look across the app**: one header, card style and accent on every screen, a home screen for returning players with a Play tab, a lighter first run and a shorter profile.
- **The weekly challenge as a game card**: live countdown, last week's result and winners, badge progress, how many entrants already qualify, and a notice to an entrant who is not in the draw yet. A paid entry is always recorded, even when the chain node lags.
- **Directions to a place on /run**, optional, from a search pill.
- **Share a run as a picture**: its own page with the blocks drawn and the numbers beside them.
- **Rest days**: one missed day no longer ends a long streak. A day is cut in the zone the run was played in.
- **Help for players who cannot pay**: up to 3 badges and 100 NFTs a day minted for free. Each badge says what it is for, and what claiming it costs, before the wallet opens.
- **Leaderboard and community show each player's badges** grouped by category.

### Changed

- The run sheet shows a run's blocks as sums that add up, one line per thing a run or a raid did.
- The run map says before Start when the block underfoot will not count, and shows the GPS notice at once when a run starts without a fix.
- The world map puts its dots on real blocks, paints them before the base map finishes loading, and has a north-up or heading-up button.

## 2026-11-08 to 2026-11-16

### Added

- **The weekly challenge launched**: paid entry split onchain, one ticket per player, approve once then enter with one tap, and a verifiable draw. Entries can be paused from a server flag.
- **The run map explains itself**: GPS getting ready, each capture as it lands, blocks already used today, what each color means, and a notice when blocks are queued.
- **Players are told who took or attacked their blocks**, and what a pass did to someone else's block (stolen, attacked, and the level it was left at). Top-10 blocks show their owner's rank.

### Changed

- Deploys replace the two app containers one at a time, so a deploy no longer drops everyone's request.
- A drive without signal keeps its blocks: a late batch is timed by when it was crossed.
- The language button shows the language it will switch you to.
- Horses can go at any speed.

### Fixed

- The run map no longer downloads the player's whole block list after every batch, and one world download runs at a time.
- One conquests total for profile, stats and badges.

## 2026-10-29 to 2026-11-07

### Added

- **Hidden treasures** to find by tapping, claimed through the relayer.
- **The relayer pays the claim**, and the NFT offer says what it costs.
- **Three map renderers** chosen once per device (WebGL2, WebGL1 and a plain grid), so phones without WebGL2 still get a working map on /run, /me and /community.
- The streak lives on the home screen, and each badge's description shows in the run summary.

### Changed

- Production moved to a self-managed VPS after the 28 Oct outage; players caught by it were told what happened on the home screen.
- The world map stays on the phone between visits, and is served already thinned to the zoom it draws.
- The leaderboard is built once every 30 s instead of on every request.
- Outside MiniPay, gas can be paid in CELO.

### Fixed

- A block you already own can be reinforced again.
- A slow GPS chip no longer locks a player out of the game, and a player can pinch the run map out past the city.
- A time zone Postgres does not know no longer breaks the profile.
- Streak days are counted in the player's own zone.
- Minting failures are reported once per kind, and the player is told to retry.

## 2026-10-28

### Changed

- **A player who already denied location no longer gets a modal that cannot help them.** /run showed its "why we need location" explainer to anyone whose device had not been through it, without asking the browser what it had already decided. For a player who denied once, that modal is a dead end: its button calls geolocation, the browser refuses without a word, and the screen looks like it should have worked. They now go straight to the banner that says how to re-enable it in the phone's settings, which is the only way back in MiniPay. The explainer is also skipped when permission is already granted, so a player whose stored flag was cleared is not asked to read it twice. Where the WebView has no Permissions API, nothing changes.

- **The profile says what minting costs, and offers a smaller batch.** The player pays the network fee for turning blocks into NFTs, and it grows with the batch: a full 700 comes to about $0.45 at today's gas price, while the screen promised "a few cents". One player on 28 Oct needed $0.37 and had $0.001. Each button now carries its own price ("Mint 586 blocks as NFTs · ~$0.38"), and anyone with more than 100 blocks gets a second option to mint just 100 for about a seventh of that. The quote is read from the chain with the same 30% buffer the affordability check uses; when the chain cannot be read the buttons simply show no price rather than a wrong one.

- **Minting blocks as NFTs works inside MiniPay again.** MiniPay refused `mintTokens` with "Permission denied" on 22 Oct: all 37 attempts from 14 players, at every batch size from 1 to 700 blocks, while `claimRun` on the same contract went through: so the button was replaced by a note there. MiniPay allowlisted the function on 28 Oct and the note is gone, so every wallet gets the button back. Nothing exercised the allowlist while the note was up (zero mint attempts between 23 and 28 Oct, because there was nothing to tap), so the first real mint is the proof.

## 2026-10-27

### Changed

- **maplibre-gl stays on 5.24, and the map now records what the phone's GPU can do.** 6.16 went out and came back the same evening. It closes GHSA-jrc7-96c5-q579 (sanitizer bypass in `DOM.sanitize()`, everything up to 6.4), but that advisory is not reachable here: both popups build their nodes with `createTextNode`/`textContent` and nothing calls `setHTML()`: while v6 drops WebGL1 and refuses to build a map without WebGL2. Of the players whose Android version we know, nearly all are on 7.x or 8.x, the generation where WebGL2 is often missing or blacklisted, and `$os_version` is absent for most of the rest, so the cost was unknown and the benefit was zero. A new `map_gpu_support` event now records WebGL level, GPU renderer and max texture size once per page load before the first map is built, so the upgrade can be decided on the real share of affected players rather than on a guess.

### Fixed

- **/me crashed instead of hiding the map when the phone had no WebGL.** `/run` and `/community` have guarded the MapLibre constructor since 23 Oct; the territory thumbnail on /me never did, so the throw took the whole page to the error screen. It now catches, shows the same "map unavailable" line the other two use, and reports `map_webgl_failed` with `path: /me`. The matcher also learns MapLibre 6's wording ("WebGL2 is required to display this map"), which none of the old patterns caught, so the guard is ready if that upgrade is taken later.

- **A lost run token was reported as a failed sponsored mint.** When the relayer refuses a claim with 403: this browser does not hold the token issued when the run started, because the run was played elsewhere or local storage was cleared: `useClaimRun` already treated it as a refusal while `useClaimAll` raised it as an error. Nothing is wrong on our side and nothing in the report is actionable, so one such claim on 27 Oct paged as a production regression. Both paths now share `sponsorRefusalFor`, which classifies 402, 429 and 403 together; the refusal is still tracked (`sponsor_refused:403`) and the retry cron still picks the run up. No change for players.

- **A phone with location switched off left /run stuck with no message.** When the browser answered POSITION_UNAVAILABLE (what Android reports when location is off at the system level), the run page kept its "requesting" state: no banner, no retry button, no event, and no way to start. A player wrote in on 26 Oct ("Can't start a run") after allowing the prompt and seeing nothing happen; PostHog shows their session ending right there. The banner now appears with a Try again button, and the text says what to change ("Turn Location on in your phone settings, allow it for this app, and try again"). The same applies when a run's first fix never arrives; once a run has a position, these errors stay transient as before. The mapping moved into `geoStatusForError` with tests.

- **The public profile counted one wallet, not the player's.** `/api/profile/<name>` (the profile page and the shared preview card) summed blocks, runs and distance for a single address, while /me and the leaderboard sum every linked wallet. A player who linked a second wallet saw 7,122 blocks on their shared card against 11,926 on the ranking. It now resolves the player's wallets with the same helper the other endpoints use; the streak already did.

- **The profile card itself had never rendered.** With the params bug above fixed, the real card went out for the first time and failed: Satori refuses a `div` with more than one child and no explicit `display`, and a number child counts as such, so `{value}` in the stats blew up every request with a 502. The counts render as formatted strings now (29,064 instead of 29064) and `opengraphImage.test.tsx` renders both cards for real and checks a PNG comes out, which TypeScript cannot do.

- **Shared profile links previewed as "Player not found".** `app/p/[username]/opengraph-image.tsx` typed the route params as a plain object and read `params.username` without awaiting; Next hands them as a promise, so the name was undefined and every preview image fetched `/api/profile/undefined`. WhatsApp, X and Telegram showed an orange "Player not found" card for every player who shared their profile, and the endpoint took 129 calls in 14 minutes on 27 Oct (57 rate-limited). The route awaits its params now, and `app/routeParams.test.ts` fails CI if a dynamic route types them without a promise.

- **/me threw a hydration error on every load.** The page rendered its wallet-dependent tree during SSR. The server has no wallet of its own and the wagmi config lives at module scope, so anonymous requests came back with the "pick a name" form: React found different HTML on the client and regenerated the tree (minified error #418, 14 players on 26-27 Oct, plus two page crashes on the same screen). Nothing wallet-dependent renders until mount, the same gate the home screen already used.

## 2026-10-25

### Added

- **Block levels read at a glance, and the top 10 have their own colors.** Level 1 now looks exactly like blocks did before levels existed (orange at 40%, gray at 25%); higher levels darken (orange to burnt orange, light to dark gray) and grow more solid, up to 85% and 60%, and level-10 blocks get a thicker outline. On /run and the /community world map, each of the top 10 players' blocks is painted in their own color instead of gray, the same color shown as a dot next to their name in the community leaderboard. Your own blocks stay orange for you. `/api/leaderboard` entries now include `linked` wallets so a player's linked wallets get the same color.

- **Blocks have levels (hex strength), off until switched on.** Today a pass over a block you already own does nothing, and anyone who passes once takes it. With `NEXT_PUBLIC_HEX_STRENGTH=on` every block gets a level from 1 to 10: passing your own block raises it one level, another player's pass lowers it one, and a pass on a level-1 block takes it, at level 1 for the new owner. One action per block per player per day (in the player's own time zone; linked wallets share it). A block loses a level for each 30 days without its owner passing, down to 1, and is only ever lost to another player. Levels live in the database; on-chain still records the owner when it changes. The run screen and summary show blocks reinforced and attacked, maps fade blocks by level, the block popup shows the level, and a run that reinforced or attacked counts for the streak. New migration `0016_hex_strength` (constant defaults, every block starts at level 1).

- **Home shows the badges a player still has to mint.** Badges are earned off-chain and only minted on the next claim, and the claim pop-up only appeared on /me and right after a run. In the last 7 days 509 players had earned badges waiting, and 49 started a claim. Opening the app now shows a card under the Start button with the pending badges, a "Mint badges" button (one signature; MiniKlaim pays the fee when the player cannot), a link to /me, and "Later", which hides it for the session until a new badge is earned. Events `badge_claim_offered` and `badge_claim_later`, and every claim event now carries `surface` (home, me, run).

### Fixed

- **Every mode has a realistic speed ceiling, not only walking.** A car, bus or moto kept every block it crossed up to 250 km/h (the plane threshold), so GPS jumps inside a drive counted as territory: of 265 motor runs to 25 Oct, 5 had a 30 s window at 259-324 km/h, and all were jumps (famoh's 96.8 km drive at 40 km/h was measured at 139.8 km). Sustained ceilings now: foot 25, bike 60, horse 70, boat 120, bus 150, car 220, moto 250 km/h (a fast car or sport bike on an empty expressway, well past the 80-120 legal limits where MiniKlaim is played; the fastest real window seen so far is 156); trains stay at 250 and planes keep only airports. Above the ceiling the run keeps moving but its blocks are rejected as `too-fast-for-mode` until the window passes; runs with no pick get the car ceiling. The same table decides when a declared mode is relabelled by speed at finish (car and moto were 180, bus 140). No banner for vehicles (it is almost always a jump); event `run_mode_too_fast` once per run. Logged as `movement guard: too fast for the declared mode`.
- **Blocks are not captured on foot at vehicle speed.** A run declared on foot kept every block even in a car or a bus: over the last 14 days 25 runs "on foot" went past 25 km/h sustained and kept 4,133 blocks (up to 255 km/h, and one spoof at 442 km/h). Above 25 km/h over a 30 s or longer window (an elite marathon pace is about 21 km/h), the run keeps moving but its blocks are rejected as `too-fast-on-foot` until it slows down again; the last decision holds between measurements. Logged as `movement guard: too fast for a run on foot` and counted in `rejected_hexes`. The run screen tells the player ("Too fast to be on foot... start a new run with the right mode") and sends `run_foot_too_fast` once per run. New migration `0017_foot_too_fast` (one boolean column, default false).

- **Streak days end at the player's local midnight, not UTC.** A run at 8 pm in Mexico was dated the next day in UTC, which left a hole and reset real streaks (erikvalle played 19–24 Oct every day and was shown a 1-day streak). The run start now sends the phone's time zone, saved on the player as `users.time_zone`; streak days and "today" are taken in that zone. Players who have not started a run since are given the main zone of the country where they hold most blocks (countries with several zones, like the USA, stay on UTC until their next run). In the top 100 this restores erikvalle's 6-day streak and the best streak, and so the streak badges, of rushdee, pae, noelgray and korex.
- **Walking your own blocks keeps the streak.** Since 23 Oct only runs with a new block counted, so a player covering territory they already own lost the day (bagwell rode 689 m on 24 Oct, pushin_p walked 1.5 km on 18 Oct, both without a new block). A finished run now also counts when the server measured at least 200 m along its hex path. Runs opened and closed without moving still do not count.
- **The public profile shows the same streak as /me.** The profile and badge checks used a single wallet, /me used every linked wallet; all three now use the linked wallets.

## 2026-10-23

### Fixed

- **Errors that only reached PostHog now reach Sentry too.** Crashes caught by the app's error boundary (337 `app_crash` events, 81 people, to 23 Oct) never reached Sentry, because React catches them before Sentry's global handlers. The boundary now reports them, and a WebGL failure that crashed the page (117 events on /run and /community) is kept as one `webgl-crash` issue instead of being dropped as map noise. Map WebGL failures handled with a notice, and 5xx responses the run screen gets from `/api/hexes` and `/api/runs/:id/claim` (~40 504s in 3 days), are reported as warnings grouped by endpoint and status, at most 3 per kind per page session.
- **PostHog no longer creates a new person on every page load.** wagmi starts each load as "reconnecting", and the analytics provider reset the identity on that first render, so every visit began as a new anonymous person (~14k people counted against ~8k players). The identity is now reset only when a wallet identified in that session disconnects, a repeat identify for the same wallet only refreshes person properties, and the player's username is attached to their person.
- **/community no longer crashes on phones without WebGL.** The world map's constructor threw into the error page (31 crashes from 14 players up to 23 Oct); it now shows a note instead of the map and skips the world download. On /run a run already tracked without the map; the notice now says the run still records instead of "runs can't start".
- **Streaks count only days with a captured block.** A run closed without capturing anything used to keep a streak alive, so streak badges could be farmed by opening and closing a run each day: 20 of the 80 wallets holding the 3-day badge got it with empty days, and 5 never captured a block. Badges already minted stay.
- **Streak badges no longer get lost.** They were granted only from the *current* streak at claim time, so a player who reached 3 or 7 days but did not claim while the streak was alive never got the badge (19 wallets). Eligibility now uses the best streak ever; they get it on their next claim.

### Changed

- **Stats and leaderboard queries are ~5x faster.** The rank in `/api/users/:address/stats` looked up `player_wallets` once per joined hex row (~230k rows per call, about 2 billion index scans so far) and took ~1.5 s; hexes are now counted per address first (~0.3 s, same ranks). The leaderboard gets the same change (1.5 s to 0.2 s, identical top 20). This runs on every /me visit and every run summary, and is a likely source of the 504s.
- **Location is explained before the phone asks for it.** On a device that never had a GPS fix, /run first shows a short sheet: why the game needs location, that only the blocks captured during a run are saved, and what to choose in the prompt. Its button fires the permission request (keeping the user gesture MiniPay iOS needs); GPS tracking waits until then. 729 people had denied location cold, and in MiniPay a denial can only be undone from the phone settings. Events `gps_prompt_shown` and `gps_prompt_accepted`.
- **Blocked location has a way back.** The blocked and timed-out banners now carry a "Try again" button (event `gps_retry`), and the blocked text also covers iPhone.

### Fixed

- **/community no longer crashes on phones without WebGL.** The world map's constructor threw into the error page (31 crashes from 14 players up to 23 Oct); it now shows a note instead of the map and skips the world download. On /run a run already tracked without the map; the notice now says the run still records instead of "runs can't start".

### Changed

- **Fee copy is accurate.** The FAQ, wallet card, terms and NFT section no longer say runs are saved "for free" or just "MiniKlaim doesn't charge". They now say playing is free, saving a run uses a small network fee from the player's wallet (usually under $0.01, more for very long runs), and MiniKlaim pays it when the player can't. EN and ES.
- **Unsettled blocks are settled automatically.** The 4-hourly `cron-retry-unminted` now also settles hexes of runs that ended more than a day ago and are still not on-chain (sponsor-capped or never claimed), up to 20,000 per pass, with the Celo attribution tag. On 23 Oct 9,724 blocks had piled up this way and were settled by hand. Declined runs are left alone. The logic moved to `lib/onchain/settleBacklog.ts`; `npm run runs:settle-backlog` uses it too.
- **World map download is 6x smaller.** `/api/hexes` without `near` returned every claimed hex as a flat row (about 24 MB of JSON at 230k hexes, repeating the owner on each row). The app now asks for `?fmt=owners`, grouped by owner (about 4 MB, 0.8 MB gzipped). Parsing the flat list was the likely cause of out-of-memory crashes on low-end phones and slow world loads on /run and /community. Old clients still get the flat shape.

### Added

- **Streak on the run summary.** After a run: "🔥 3-day streak · Capture a block tomorrow to reach 4 days", naming the badge when tomorrow unlocks one. Event `streak_shown`.

## 2026-10-22

### Changed

- **Transactions carry MiniKlaim's official Celo attribution tag.** Every write tx (player claims, badge and reward claims, NFT mints, link tx, relayer captures) now ends with the ERC-8021 tag issued by the Celo Attribution Tag Registry instead of the self-chosen `miniklaim` code, which no registry tracked. The tag is read from `NEXT_PUBLIC_CELO_ATTRIBUTION_CODE` and kept out of the repo at Celo's request; with it unset, txs go untagged. `@celo/attribution-tags` bumped to 0.5.

### Fixed

- **No more dead-end "Mint your blocks" inside MiniPay.** MiniPay refuses the `mintTokens` transaction with "Permission denied" whatever the batch size: all 37 mint attempts from 14 players on 22 Oct failed (1 to 700 blocks), while run claims on the same contract go through. Inside MiniPay the profile now shows the recorded blocks and a note that minting isn't available there yet, instead of a button that always fails. Other wallets still mint. To be reverted once MiniPay allows the call.

## 2026-10-21

### Changed

- **Support messages are sent from the app, not the email app.** The support form now posts to `/api/support`, which sends the ticket to support@ through Resend with reply-to set to the player. A topic, a real description (15+ characters) and a reply email are required; the wallet, device and app version are added automatically, and a screenshot can be attached. Three messages per hour per player, plus a honeypot for bots. If sending fails, the form offers the old prefilled email as a fallback. The support address is no longer shown as link text on About ("Contact support"), so players stop copying it into empty emails: of ~74 support emails to 21 Oct, ~45 were empty, a name, a phone number or "Hi", and almost none came through the form. Needs `RESEND_API_KEY` on Railway.

### Fixed

- **Claims no longer dead-end when MiniPay errors.** When the player's own claim tx failed for a reason other than a decline ("An internal error was received", "User not authenticated", "Only SecretKey is supported", the wallet's RPC host unreachable), the app asked the relayer to pay and the server refused because the player "can pay". On 20-21 Oct that left 24 run claims and 23 badge claims with nothing settled. Any non-decline failure of the player's tx now counts as "cannot pay right now"; the run token and the daily cap still apply.
- **NFT mint failures are diagnosable.** All 32 mint attempts on 20-21 Oct failed and were logged only as "tx". The wallet's message and a kind (`no_fee`, `wallet_internal`, `tx`) now go to PostHog and Sentry, and a fee shortfall tells the player to top up.

## 2026-10-20

### Added

- **Support form before the email opens.** "Help" in the footer and the support address on About and Privacy now open a short form: pick what it is about and describe what happened (at least a short sentence) before the email app opens with that text, the wallet, device and app version. 37 of 84 support emails (7-20 Oct) arrived empty or with just a name.

- **Runs of any length settle in one approval** (Hexes v2, behind `NEXT_PUBLIC_<CHAIN>_HEXES_RECORDS`). A capture is recorded on-chain instead of minted as a token: ~3k gas per block instead of ~28k. One player tx now carries up to 8,000 blocks instead of 700. Runs over 700 blocks were 1% of runs but half of all blocks, and could only settle through the capped relayer. Blocks that are already NFTs still move to whoever recaptures them.
- **Live on Celo mainnet** since 2026-10-20 16:29 UTC (Hexes implementation `0xf0250e4f530c38f6eca3c1936fb478a18ee05d7f`, verified on Blockscout). Migration `0014_hexes_v2_markers` fixes the token markers around the switch.
- **Backlog settled.** Every finished run that had not reached the chain (16 runs capped by the daily sponsor allowance, 280 never reported, 37 denied because the player could pay) was recorded by the relayer: 34,922 blocks in 303 txs, ~3.5k gas each. `npm run runs:settle-backlog` repeats it when needed.
- **Mint your blocks as NFTs** from the profile, when you choose: up to 700 per tx, you pay the fee. Backed by `mintTokens` with a 15-minute voucher; a block that already has a token is skipped.

- **Pick how you move before Start.** On foot, bike, motorbike, car, bus, train, plane, horse or boat; the last pick is remembered, so only the first run asks. The pick becomes the run's label. A car in city traffic averages bike speed with its stops, so the speed-only label called a 7-minute drive a bike (20 Oct). Speed still checks the pick: a run "on foot" at motor speed is logged for review.
- **Best sustained speed per run** (`max_sustained_kmh`, 30 s windows along the hex path). With no pick (older clients), a slow average with a motor-speed stretch is labelled a car.

### Fixed

- **Error screen after switching pages on some Android MiniPay WebViews** (MINIKLAIM-T). React removes the previous page's hoisted `<head>` tags with `parentNode.removeChild`, and on those WebViews the tag was already gone. The error screen now reloads the page once instead of stopping there.

### Changed

- **Better diagnostics.** Every `<head>` change outside React is recorded as a Sentry breadcrumb, and the `removeChild` error carries a snapshot of `<head>`, so the next event shows what removed the tag. Errors thrown entirely inside a wallet extension's injected script (MetaMask "Failed to connect", MINIKLAIM-13) are kept but sent as warnings, tagged `source: wallet-extension`, and grouped per extension and message.

## 2026-10-19

### Fixed

- **Driving no longer counts as flying.** The in-flight check measured speed between two claim batches by server clock, but phones hand GPS fixes over in bursts (iOS WebViews especially), so one batch could carry 15 s of driving and land a second after the previous one. A car at 55 km/h read as 278-823 km/h and its blocks were dropped as airborne (18 Oct: 39 blocks over two runs). Speed is now measured over a window of at least 30 s (`airborneStep`, migration `0011_air_window`); a real flight is still caught within the first window.
- **Sponsored claims survive a dropped connection.** Sponsor and voucher calls retry up to three times on a network drop or gateway error, and a repeated sponsor call that finds the first one still minting counts as sponsored (MINIKLAIM-12, -G, -X, -7).
- **Runs work on phones that cannot draw the map.** GPS tracking used to start only once the map loaded, so a device without WebGL, or whose GPU fails MapLibre's shaders, could not capture at all. Tracking now starts without the map after 10 s, or at once when the map cannot be created (MINIKLAIM-W).
- **No crash when the run page closes under a finger.** Layer listeners are taken off before the map is removed; a tap during unmount read the cleared style (MINIKLAIM-4).
- **Stale tabs after a deploy.** Next `deploymentId` (the Railway commit) turns version skew into a hard navigation, and chunk-load errors outside React boundaries reload the page once (not on `/run`).
- **Old Android WebViews in MiniPay.** The Startale connector is left out inside MiniPay; its IndexedDB open failed there (MINIKLAIM-10, -11, -K).

### Changed

- **Session replay is off on constrained devices** (2 GB RAM, two cores, or data saver). The recorder script arrived truncated through a data-saver proxy and threw (MINIKLAIM-Y).
- **Sentry filters** wallet-extension "not authorized yet" rejections (MINIKLAIM-Z), the old-WebView IndexedDB failures, and errors whose every frame sits in PostHog's proxied scripts.

## 2026-09-23

### Added

- **One wallet approval per run.** New `MiniKlaimClaimRouter` settles a finished run's hexes and badges in a single `claimAll` transaction, so finishing a run costs one approval instead of two. MiniPay blocked the Mini App listing over this: its provider is plain EIP-1193 with no EIP-5792 (`wallet_sendCalls`), so the wallet cannot bundle calls and the batching has to live in a contract. The router holds `CAPTURER_ROLE` on Hexes and `MINTER_ROLE` on Badges and always mints to the caller, which needs no upgrade to either live contract and no address change. Deliberately non-upgradeable. Gated on `NEXT_PUBLIC_<CHAIN>_CLAIM_ROUTER_ADDRESS`; unset falls back to the previous two-transaction path. Not deployed to any chain yet.
- **`POST /api/runs/[id]/claim-all/voucher`** issues the single EIP-712 voucher covering a run's hexes plus every earned-but-unheld badge.
- **17 new Foundry tests** for the router (voucher forgery, cross-player replay, padded id lists, nonce reuse, idempotent re-claims, role revocation as a kill switch). Suite is now 74 passing across four files.
- **`@/*` path alias in `vitest.config.ts`**, mirroring tsconfig. Any test importing an app module previously failed with "Cannot find package".

### Fixed

- **Duplicate claim prompts after finishing a run.** Two of the prompts MiniPay complained about were races, not design. `usePendingClaim` refetches on `window.focus`, and in MiniPay the wallet drawer opening and closing _is_ a focus event; since `hexes.mint_tx_hash` is only written after `sendTransaction` resolves, the pending-claim prompt offered the player the very run they were approving. Separately, `BadgeClaimPrompt` compares chain-read `heldIds` against voucher eligibility, and a submitted badge transaction is invisible to that read until it confirms. New `lib/wallet/claimInFlight.ts` registry, consulted by both prompts, closes both windows. Not a regression of the earlier `authorizationList: []` fix: that one made `heldIds` come back non-empty at all, this is the timing window that remains once it works.

### Documentation

- **Docs reconciled against live state** rather than against each other. Corrections: the basemap is OpenFreeMap, not CARTO (swapped 2026-08-27); `cron-retry-unminted` runs `0 */4 * * *`, not `*/20 * * * *` (confirmed from the Railway service manifest); the Foundry suite is 74 tests, not 57.
- **New "Funding the relayer" runbook** in DEPLOYMENT.md. The relayer's gas balance is an availability dependency: when it runs dry, sponsored mints and the retry cron fail and player territory silently stops reaching the chain. Documented with the real failure signature and the reason Celo needs a larger buffer than Soneium (200 gwei base fee vs ~0.001 gwei).
- **Production env drift recorded**: `NEXT_PUBLIC_SITE_URL` is not actually set on the `web` service, and the legacy `NEXT_PUBLIC_MINIKLAIM_*` address vars are still present but dead.

## 2026-08-08

### Added

- **Open-mode capture: any transport counts.** Walk, run, bike, drive, fly - the game claims every hex you cross regardless of speed. New `interpolateHexIds` helper walks the segment between GPS pings so hexes are never skipped, and the `/api/runs/[id]/claim` endpoint accepts batched hexes in one round trip.
- **PostHog product analytics + session replay + Web Vitals + exception capture.** Typed event catalog (`lib/analytics.ts`), same-origin `/ingest` proxy so mobile ad blockers cannot drop calls, `capture_exceptions` wired to global `window.onerror`. Dashboard "MiniKlaim health" pinned in the project with 5 tiles (run funnel, onboarding engagement, wallet-env split, LCP p75 by pathname, exceptions). Alert fires if exceptions exceed 5/hour.
- **Emoji sweep** on high-value UI strings across EN and ES: 📋 Copy link, ✅ Copied, 🗺️ Move anywhere, 👤 Pick your name, 🏆 Capture more territory, 🏅 Badges, 💰 Rewards, 🔗 Link another wallet, ✨ Pick a name, 💬 Get in touch.
- **`Privacy · Terms` footer** on the home page. Data showed 0 discovery through /about; MiniPay Stage 2 also requires these linkable from the home surface.
- **Vitest test runner** wired with `test` + `test:watch` scripts. First suite: `lib/map/hex.test.ts` covering `interpolateHexIds` (6 tests, all pass).
- **`/dashboard` admin page localized** via `serverT` so partners opening it in either language see a polished view. Duplicate "Claim txs" label disambiguated to "Hex claim txs" vs "Badge claim txs".

### Changed

- **Copy neutralization** where wording gated the mental model on running: home CTA "Sign in to run" -> "Sign in to play"; welcome body "running game" -> "game" with "on foot, by bike, in a car" aside; `me.runs.running` badge -> "active"; onboarding step 1 -> "Move anywhere". Farcaster manifest description + tags aligned. Kept: MiniKlaim name, "Run it. Klaim it." tagline, 🏃 emoji, short button labels.
- **Speed display switched to a rolling 30s window** in the live banner (`formatRollingSpeed`). The run summary still shows session average (`formatSpeed`). No upper km/h cap.
- **Spanish orthography restored** across the dictionary and on-chain badge names: `Un ano` -> `Un año`, `dias` -> `días`, `Estadisticas` -> `Estadísticas`, `Terminos` -> `Términos`, `Anonimo` -> `Anónimo`, etc.
- **Retry-unminted cron** now waits for each chunk's tx receipt before firing the next (fixes a nonce collision that rejected chunk 2 with "Missing or invalid parameters"). Cron schedule moved from every 20 min to every 4 hours.

### Fixed

- **Locale toggle** was silently a no-op for 20 of the 21 components that consume the i18n hook. Each had its own `useState<Locale>` copy. Now backed by a `useSyncExternalStore` over module-level state; a single toggle flips every consumer, and `router.refresh()` re-runs server components so the home tagline and `/p/[username]` update too.
- **GPS position dot** was blank until the first high-accuracy `watchPosition` update (5-30s on mobile, sometimes never on iOS MiniPay). Three chained bugs - eager primer never painted, source-not-ready race with the map's `load` event, accuracy filter dropping the whole sample including the render. Extracted `renderPositionDot` helper called from all three sites; accuracy gate now only affects capture, not the visual marker.
- **`badgeArt.ts` `BADGE_META_ES`** contained multiple ASCII-only Spanish words, most visibly `Un ano` (anus) for badge 33 instead of `Un año` (one year). Fixed across all 55 badges.

### Removed

- **Anti-cheat rate limits and speed caps.** `HEX_RATE_LIMIT_PER_MIN`, `MIN_SECONDS_BETWEEN_HEX`, `RUN_AVG_SPEED_MAX_MPS`, and `validateFinish` are gone by product decision. Kept `ACCURACY_MAX_METERS = 30` (UX) and `DISTANCE_MAX_PER_CAPTURE = 10000` (GPS-teleport bug canary).
- **25 stale branches** (10 local, 15 remote) - all already merged into `main`.

## 2026-08-01

### Added

- **ERC-8021 attribution tags** on every Celo write transaction (`captureBatch`, `mintBatch`, `claimRun`, `claimBadges`, link tx, future rewards claim). Impact tracking to the Celo ecosystem starts here.
- **GPS spoof validation** (`lib/runs/validation.ts`): server-authoritative rejection of hex claims that fail accuracy (>30m), rate (>15/min), interval (<2s), or per-capture distance (>200m) checks. Whole-run reject at `/finish` for avg speed >8 m/s.
- **Fee abstraction extended to USDC and USDT** via `pickFeeAdapter`. Players with only USDT or USDC can now pay Celo gas via CIP-64 (was USDm-only).
- **Analytics endpoint expanded** (`/api/stats/analytics`) with DAU / WAU / MAU, D1/D7/D30 retention cohort averages, top 10 countries by hex count, and on-chain tx counts in 24h and 7d windows.
- **Auto-finalize orphan runs cron** closes runs stuck without `endedAt` after 6h.
- **Retry-unminted-hexes cron** re-runs `captureBatch` for runs whose hexes never made it on-chain.
- **8 new database indices** (migration 0005) on hot-path columns: `hexes.owner_address`, `hexes.run_id`, `hexes.country`, `hexes.minted_at`, `hexes.(run_id, claimed_at)`, `runs.(user_address, started_at)`, `runs.started_at`, `runs.ended_at`.
- **Celo Sepolia** (chain 11142220) added to the chain registry for testnet iteration.
- **Rewards system code** shipped dormant: `MiniKlaimRewards.sol` (UUPS, USDm vault, EIP-712 voucher claim) + backend voucher endpoint + client hook + `/me` section. All guarded by `NEXT_PUBLIC_CELO_REWARDS_ADDRESS`; UI auto-hides while unset. Activation deferred until MiniPay Stage 2 listing.

### Changed

- **Link flow (`/api/link/redeem` + `LinkExisting` + `LinkWallet`)** now uses an on-chain tx-based ownership proof instead of `useSignMessage`. Fixes a silent failure inside MiniPay (which does not support `personal_sign`). Works uniformly across MiniPay, Farcaster, Startale, and browser wallets.
- **Speed display** in the run summary and live banner switched from pace (`M:SS/km`) to `km/h`. Universal unit.
- **Wrong-network banner** copy moved to i18n (`home.cta.wrongNetwork`) so it no longer leaks the raw chain id or the word "Chain".
- **Relayer transactions** (`captureBatch`, `mintBatch`) refactored from `writeContract` to `encodeFunctionData` + `sendTransaction` to allow the ERC-8021 suffix.

### Fixed

- `hexesContract` and `badgesContract` were `null` in `/api/stats/analytics` after the legacy env-var fallback was removed. Now populated from `NEXT_PUBLIC_CELO_HEXES_ADDRESS` / `_BADGES_ADDRESS`.
- SQL `GROUP BY` bug in the retry-unminted-hexes cron script (`ORDER BY r.ended_at` required `MIN()` aggregation).

### Removed

- Legacy env var fallbacks `NEXT_PUBLIC_MINIKLAIM_HEXES_ADDRESS` and `NEXT_PUBLIC_MINIKLAIM_BADGES_ADDRESS`. Use `NEXT_PUBLIC_CELO_HEXES_ADDRESS` and `NEXT_PUBLIC_CELO_BADGES_ADDRESS`.
- `lib/linkChallenge.ts` dead code (was only used by the `personal_sign` path).

## 2026-07-15

### Added

- **Persistent bottom tab bar** across all routes: You, Community, Help, Stats.

## 2026-07-14

### Changed

- **UI blockchain-jargon sweep**: single-tap sign-to-run, "You" in nav, various copy cleanups aligned with MiniPay Stage 2 rules. (Missed `Chain X` in the wrong-network banner; fixed on 2026-08-01.)

## 2026-07-07

### Added

- **Cross-wallet identity merge**: stats, runs, badges, and leaderboard aggregate across all wallets linked to the same player.
- **Pending-claim prompt**: recovers un-minted hexes from finished runs when the client dropped mid-mint.

### Fixed

- Territory map now colors hexes across every linked wallet.
- `/me` shows all territory and keeps hexes visible when zoomed out.
- Aggregate SQL queries in runs and stats fixed an array-cast that truncated totals for high-mileage users.

## 2026-06-17

### Added

- **Onboarding link flow**: explicit steps, sign-note UI, and a "create new account" branch. **Note**: this introduced a `useSignMessage` call that silently broke MiniPay linking. Fixed 2026-08-01.

## 2026-05 to 2026-06

### Added

- **Farcaster Mini App** support with signed `accountAssociation`, `farcasterMiniApp()` wagmi connector, and `sdk.actions.ready()`.
- **Soneium (chain 1868)** added as a second supported chain via Startale connector; contracts deployed and verified on Blockscout.
- **Multichain runtime wiring**: chain-aware API routes, conditional fee currency (USDm on Celo, native on Soneium at that time).
- **UUPS-upgradeable Hexes and Badges contracts** replaced the initial non-upgradeable versions.
- **Player-submitted claim flow**: `claimRun` on Hexes and `claimBadges` on Badges, gated by EIP-712 vouchers signed by the backend. Sponsored fallback via `sponsor-mint` endpoints.
- **Badge catalog** grew to 55 across 8 categories (Territory, Runs, Single-run feats, Distance, Streaks, Cities, Conquest, Countries), with hexagon medallion art and ERC-1155 metadata routes.
- **Locale switcher** (EN / ES) pinned in root layout.
- **`/stats` on-chain section** with hex counts, capture tx counts, unique holders, contract addresses linked to Celoscan.
- **Apex HTTPS**: DNS swap to Railway CNAME, Let's Encrypt cert. Both `miniklaim.fun` and `www.miniklaim.fun` serve HTTPS 200.

## 2026-05-16 (initial)

- Project scaffolded on Next.js 15, wagmi + viem, MapLibre GL, Postgres, Foundry, Celo mainnet. Territory-capture running-game MVP.

---

Historical entries before 2026-05-16 (project inception) are omitted; consult `git log --all --reverse` if you need the full pre-release history.
