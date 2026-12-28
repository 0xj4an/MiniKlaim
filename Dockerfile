# Hidden treasures (lib/drops). Declared before the first stage so both the
# build (the client inlines them) and the runtime (scripts/drops.ts and the
# envSkew check read process.env) get the same value. Proxy deployed
# 2026-11-04 at block 81903330.
ARG NEXT_PUBLIC_CELO_DROPS_ADDRESS=0x19cE0B7C48608286A7872147f89F70896D0e67c6
ARG NEXT_PUBLIC_TREASURES=on

FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json .npmrc ./
RUN npm ci

COPY . .

# Build-time env vars (NEXT_PUBLIC_* baked into the JS bundle).
# DATABASE_URL must be set so lib/db/index.ts does not throw at import time
# during page data collection. The real value comes from .env at runtime.
ARG DATABASE_URL=postgresql://build:build@localhost:5432/build
ARG NEXT_PUBLIC_SITE_URL=https://www.miniklaim.fun
ARG NEXT_PUBLIC_CELO_HEXES_ADDRESS=0x9945dDEAa9C52c3C4e667B71B698c4e4551F242B
ARG NEXT_PUBLIC_CELO_BADGES_ADDRESS=0x79c5d6365f447d1F707EA6d4bDE5D6A96f181cf7
ARG NEXT_PUBLIC_SONEIUM_HEXES_ADDRESS=0x4FE122eC088501Be53c5a12E1f0F313eD71AeB4C
ARG NEXT_PUBLIC_SONEIUM_BADGES_ADDRESS=0xa9ab7390f79B937C9c0a1FDFA1A40C2E145eAbd8
ARG NEXT_PUBLIC_CELO_CLAIM_ROUTER_ADDRESS=0x9C3369e1519B03c16C329aCE13dB528eC8Ca8c74
ARG NEXT_PUBLIC_LINK_VERIFIER_ADDRESS=0x8da26Ae1B32a7e4Cd158622D7d70Fe16D6F1dE83
ARG NEXT_PUBLIC_POSTHOG_KEY=phc_BfGaTTfndhRm2goNFmbvVSJRBju7onARjVxjYhrLJpZe
ARG NEXT_PUBLIC_SENTRY_DSN=https://632fb1ef18a8c06c5173be4ee4fa3b4e@o4512063261179904.ingest.us.sentry.io/4512177112416256

# Celo mainnet has run the v2 Hexes proxy since 2026-10-20, so this is 1 and
# not blank. An ARG with no default is empty at build time unless the build
# passes it, and `hexesRecords === "1"` decides a lot: with it off the profile
# hides "mint your blocks", `settleBacklog` returns `not-v2` and the
# settlement cron does nothing, and captures fall back to the v1 path that
# mints an ERC-721 per block instead of recording them. The move to the VPS
# dropped it and all three went quiet (29 Oct 2026).
ARG NEXT_PUBLIC_CELO_HEXES_RECORDS=1

# Hex strength (lib/runs/hexStrength.ts) reads "on", and it has to be ON HERE,
# at build time, not only in the runtime env.
#
# The client inlines it (app/run/page.tsx: `const HEX_STRENGTH =
# isHexStrengthEnabled()`), and with it false `hexesToQueue` strips the blocks
# the player already owns before they are ever sent. So a runtime-only
# NEXT_PUBLIC_HEX_STRENGTH=on left the server ready to reinforce and the client
# never sending anything to reinforce: a player running over their own route
# saw the new blocks painted and the ones they already held ignored, with no
# error anywhere (reported 29 Oct 2026).
ARG NEXT_PUBLIC_HEX_STRENGTH=on

# Inherit the treasure values declared at the top.
ARG NEXT_PUBLIC_CELO_DROPS_ADDRESS
ARG NEXT_PUBLIC_TREASURES

# Must be passed with --build-arg (or compose `build.args`) from the
# environment: the attribution tag is the one Celo asks stay private, so it
# gets no default here. Blank means every write tx goes out untagged and the
# activity is not credited to MiniKlaim.
ARG NEXT_PUBLIC_CELO_ATTRIBUTION_CODE

# Unset on Celo mainnet today: only the /api/health report reads it.
ARG NEXT_PUBLIC_CELO_REWARDS_ADDRESS

# Testnet and Soneium; blank is correct until those are deployed.
ARG NEXT_PUBLIC_CELO_SEPOLIA_HEXES_ADDRESS
ARG NEXT_PUBLIC_CELO_SEPOLIA_BADGES_ADDRESS
ARG NEXT_PUBLIC_CELO_SEPOLIA_CLAIM_ROUTER_ADDRESS
ARG NEXT_PUBLIC_CELO_SEPOLIA_REWARDS_ADDRESS
ARG NEXT_PUBLIC_CELO_SEPOLIA_HEXES_RECORDS
ARG NEXT_PUBLIC_SONEIUM_CLAIM_ROUTER_ADDRESS
ARG NEXT_PUBLIC_SONEIUM_HEXES_RECORDS

# Source maps upload; blank just skips it.
#
# Two ways in, and neither leaves the token in the image:
# - The GitHub Actions build (.github/workflows/image.yml) mounts it as a
#   BuildKit secret, `--secret id=sentry`, readable only during the RUN below
#   and never written to a layer. That image is pushed to a PUBLIC registry.
# - The local fallback build in ops/deploy.sh still passes it as this build
#   arg. A build arg is recorded in the builder stage's history, which is why
#   only the runner stage ships, and why the public build never uses it.
ARG SENTRY_AUTH_TOKEN

# The commit this image is built from. Railway supplied this for free as
# RAILWAY_GIT_COMMIT_SHA; here the build has to pass it. Blank is not
# harmless: next.config.ts then has no `deploymentId`, so a tab left open on
# the old build calls Server Actions and chunks this build no longer has
# instead of doing a clean hard navigation, and every support email reports
# "App: dev" with no way to tell which build a player was on.
#   docker compose build --build-arg BUILD_COMMIT_SHA=$(git rev-parse HEAD)
ARG BUILD_COMMIT_SHA

# Two caps on what the build may take from the machine, because the machine is
# shared. The VPS has 30 GiB and runs about forty containers; this build used
# to peak near 25 GiB of it, and on 7 Nov 2026 that left the host with 1.27 GiB
# available and the kernel killing whatever it found, including the running
# site (~7 min down, MINIKLAIM-1E).
#
# NEXT_BUILD_CPUS caps how many static-generation workers Next forks
# (next.config.ts reads it into `experimental.cpus`); without it the default is
# cpus-1, which is 7 here.
#
# NODE_OPTIONS caps each of those processes' old space. Workers inherit it, so
# the ceiling is roughly (workers + 1) x this, about 9 GiB instead of 25. 3 GiB
# rather than something tighter because the prebuild step holds the ~135k-entry
# cities index in memory and a build that OOMs is a deploy that does not
# happen.
#
# If the build ever does run out of heap, the failure is safe: `set -e` in
# ops/deploy.sh aborts before migrate and before `up`, so the running
# containers are untouched. Raise this, do not remove it.
ARG NEXT_BUILD_CPUS=2
ENV NEXT_BUILD_CPUS=$NEXT_BUILD_CPUS
ENV NODE_OPTIONS=--max-old-space-size=3072

# prebuild extracts the cities JSON, then next build. The secret, when
# mounted, wins over a blank build arg; neither is exported past this RUN.
RUN --mount=type=secret,id=sentry,required=false \
    if [ -z "$SENTRY_AUTH_TOKEN" ] && [ -s /run/secrets/sentry ]; then \
      SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry)"; export SENTRY_AUTH_TOKEN; \
    fi; \
    npm run build

# Drop the build-only packages before the runner copies node_modules.
#
# The runner takes the builder's tree wholesale, so typescript, eslint, vitest,
# tailwind, postcss, prettier and the @types packages were all shipping into
# production: 1.3 GB of node_modules in a 2.87 GB image. Nothing runs them
# there, and the layer has to be written out on every deploy, which is the
# phase that takes the host's available memory down to 3.4 GiB (page cache
# while the tarball is written; reclaimable, but it is the squeeze that is
# left after the build itself was capped).
#
# Two packages had to move to `dependencies` first, because production really
# does import them and pruning them would have broken the container: the
# runner loads `next.config.ts`, which imports @next/bundle-analyzer, and the
# settlement and challenge scripts import dotenv. Checked by grepping the
# non-test code for every devDependency rather than assuming.
#
# `typescript` is NOT needed to load a TypeScript config: Next transpiles
# next.config.ts with its own SWC bindings and reads tsconfig.json with its
# bundled comment-json. Verified in next/dist before pruning.
#
# If this ever does prune something production needs, the failure is contained:
# ops/deploy.sh replaces the standby first and waits for it to serve, so a
# container that cannot boot aborts the deploy with the primary still up.
# Bundle the settle script (scripts/build-scripts.mjs): the settle loop then
# starts each pass in about a second instead of 15-50 s of tsx compiling at
# up to 1.8 cores, which competed with the web containers (24 Dec 2026).
# package.json challenges:settle runs dist/ when it is there, tsx otherwise.
RUN node scripts/build-scripts.mjs

RUN npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ARG NEXT_PUBLIC_CELO_DROPS_ADDRESS
ARG NEXT_PUBLIC_TREASURES
ENV NEXT_PUBLIC_CELO_DROPS_ADDRESS=$NEXT_PUBLIC_CELO_DROPS_ADDRESS \
    NEXT_PUBLIC_TREASURES=$NEXT_PUBLIC_TREASURES

# The cities index is ~135k entries and costs ~55 MB of heap the first time
# a capture resolves a city, on top of the Next.js baseline. Node sizes its
# old space from the container limit, so a 512 MB container left it ~256 MB
# and the process died in a restart loop (29 Oct 2026). Ask for the heap
# explicitly instead of inheriting whatever the limit implies.
ENV NODE_OPTIONS=--max-old-space-size=1536

# Next writes its render cache under .next, so that is the one folder the app
# user owns. Everything else stays root-owned: the server can read its own
# code but not change it.
COPY --chown=node:node --from=builder /app/.next ./.next
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/public ./public
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
# The maintenance jobs (settle the backlog, finalize orphan runs, retry
# unminted hexes) and the migration step run from here. They used to be
# Railway cron services against the Railway database; that database is gone
# and those services are asleep, so without the scripts in the image there
# is nowhere left to run them. tsx and drizzle-kit are already present as
# non-dev dependencies.
COPY --from=builder /app/scripts ./scripts
# The bundled settle script, built above.
COPY --from=builder /app/dist ./dist
# tsx resolves the `@/...` imports through tsconfig paths, and the files
# under lib/ import each other that way. Without it `runs:settle-backlog`
# dies in resolveTsPathsSync while `runs:finalize-orphans`, which only
# uses relative imports, runs fine. Verified on the VPS, 29 Oct 2026.
COPY --from=builder /app/tsconfig.json ./tsconfig.json

# Run as the image's unprivileged user (uid 1000), not as root. The cron
# containers use this image too; what they write goes to /tmp.
USER node

EXPOSE 3000
# Start Next directly, not through npm. With "npm start" npm is PID 1: on
# SIGTERM it exits in about 0.5 s and next-server dies with it, cutting every
# open request (QA, 24 Dec 2026: a 20 s request was cut at 2.5 s). Sent to
# next-server itself, SIGTERM lets open requests finish (the same request
# ended 200 at 20 s). Keep these flags the same as the "start" script in
# package.json; the two must not drift. The cron containers built from this
# image all set their own command in docker-compose, so this only changes
# miniklaim and miniklaim-standby.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--keepAliveTimeout", "125000"]
