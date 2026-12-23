import bundleAnalyzer from "@next/bundle-analyzer";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

const withBundleAnalyzer = bundleAnalyzer({
  // Set ANALYZE=true when running `npm run build` to open the interactive
  // HTML report. Off by default so normal builds are unaffected.
  enabled: process.env.ANALYZE === "true",
});

// The commit this image was built from. Railway set RAILWAY_GIT_COMMIT_SHA
// for free; the VPS build has to pass BUILD_COMMIT_SHA itself, and when
// neither is there the build is anonymous: the version reads "dev" and
// `deploymentId` is undefined, which silently gives up version-skew
// protection. The Railway name is still read so nothing breaks if a build
// runs there.
const BUILD_SHA =
  process.env.BUILD_COMMIT_SHA?.trim() ||
  process.env.RAILWAY_GIT_COMMIT_SHA?.trim() ||
  "";

// Build-time worker cap, read by `experimental.cpus` below. Blank or
// unparseable means "whatever Next would have chosen", which is the right
// answer anywhere that is not a shared host.
const BUILD_CPUS = Number(process.env.NEXT_BUILD_CPUS) || undefined;

// Sent with every response. Framing is deliberately not restricted: Farcaster
// and Startale open the app inside their own frame, and an X-Frame-Options or
// frame-ancestors here would break it there. The CSP stays to the two
// directives that cannot affect wallets, map tiles or analytics.
const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Content-Security-Policy",
    value: "object-src 'none'; base-uri 'self'",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Nothing uses next/image, so the /_next/image optimizer would only be an
  // endpoint that decodes images for whoever calls it. This turns it off.
  images: { unoptimized: true },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // Short commit of this build, shown in support emails, so a player's
  // ticket can be tied to a build.
  env: {
    NEXT_PUBLIC_APP_VERSION: (BUILD_SHA || "dev").slice(0, 7),
    // The release Sentry tags events with. Full sha, matching the releases
    // Railway used to create, so the history lines up. Empty on a local
    // build, which `sentryInitOptions` reads as "no release".
    NEXT_PUBLIC_SENTRY_RELEASE: BUILD_SHA,
  },
  // No `deploymentId`, and the reason is measured. Setting it appends
  // `?dpl=<sha>` to every static asset URL, and on Next 16 the page then
  // references each chunk twice, once with the query and once without, so the
  // browser treats them as two URLs and downloads the same JavaScript twice.
  // Measured on /run from a throttled phone: 491 KB of 1,575 KB of static
  // JavaScript, 31% of it, was the duplicate. On a 250 kbit/s connection that
  // is sixteen seconds of nothing, and on a worse one the page never finished
  // loading at all.
  //
  // What it bought was version-skew protection, and the docs for this version
  // are explicit that the query string is not part of that: "Next.js does not
  // read the `?dpl=` query parameter on incoming requests", it is for cache
  // busting, which Turbopack's content-hashed filenames already do. The skew
  // protection itself rides on the `x-deployment-id` headers.
  //
  // And the case it protects against is already handled here: a tab on an old
  // build that fails to load a chunk hits `isChunkLoadError` in
  // lib/client/chunkReload.ts, which reloads the page, from both
  // `app/error.tsx` and `instrumentation-client.ts`. That is the same hard
  // navigation, and it predates this option. PostHog counts it:
  // `stale_chunk_reload` runs 0 to 2 a day. Charging every visitor 491 KB to
  // spare one or two people a reload they already get automatically is the
  // wrong way round, so the option goes and the handler stays.
  //
  // BUILD_SHA is still used above, for the Sentry release.
  // Pin the Turbopack workspace root to this directory so it does not climb up
  // to ~/pnpm-lock.yaml and get confused about which project is the root.
  turbopack: {
    root: __dirname,
    rules: {
      // Client only: 21 KB gzipped of tracing code no phone uses. Not
      // `removeTracing` below, which also turns tracing off on the server.
      "*.js": {
        condition: {
          all: ["browser", { path: /node_modules\/@sentry\// }],
        },
        loaders: ["./lib/bundler/sentryClientNoTracing.cjs"],
      },
    },
  },
  // Ship browser source maps in production. The repo is public (MIT) so there
  // is no IP concern, and the maps let DevTools and Lighthouse insights reach
  // the original sources for real-user debugging.
  productionBrowserSourceMaps: true,
  experimental: {
    // How many worker processes `next build` may fork for static generation.
    //
    // Left alone, Next takes `os.cpus().length - 1`, which on the VPS is 7,
    // and each worker is a Node process that sizes its own heap from the
    // machine: 8 processes on a 30 GiB box asked for about 25 GiB between
    // them. The VPS also runs 40-odd other containers, so the build did not
    // fail, it starved everything else: on 7 Nov 2026 at 10:45 UTC the host
    // went to 1.27 GiB available and the kernel started killing processes,
    // taking the site down for about 7 minutes (MINIKLAIM-1E, reported twice
    // as unexplained downtime because the deploy also wiped the container
    // logs that would have shown it).
    //
    // Set from the environment rather than hardcoded so a laptop with memory
    // to spare keeps building at full width; the Dockerfile passes 2, which
    // is what the VPS can afford. Undefined falls back to Next's default.
    // `build/index.js` honours an explicit value verbatim, so this is a cap
    // and not a hint.
    cpus: BUILD_CPUS,
    // Tree-shake barrel exports from these wallet libs. We only use a handful
    // of hooks/utilities but the default Next import pulls in the whole
    // package, inflating client bundles by ~150 KiB on the home route where
    // most of these are never invoked.
    optimizePackageImports: [
      "wagmi",
      "viem",
      "@wagmi/core",
      "@tanstack/react-query",
      "@farcaster/miniapp-sdk",
      "@farcaster/miniapp-wagmi-connector",
      "posthog-js",
    ],
  },
  // Proxy PostHog through same-origin /ingest so MiniPay's WebView and mobile
  // ad blockers don't drop calls to us.i.posthog.com. Assets go to the static
  // host, everything else to the ingest host. Region: US.
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
    ];
  },
  // PostHog ingest endpoints have trailing slashes. Next's default strips them
  // from source patterns, breaking the rewrite. Skip trailing-slash redirects
  // so requests reach PostHog verbatim.
  skipTrailingSlashRedirect: true,
};

export default withSentryConfig(withBundleAnalyzer(nextConfig), {
  org: "0xj4an",
  project: "miniklaim",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  // Name the release explicitly instead of letting the plugin guess from
  // git: the Docker build has no .git, so the guess was nothing.
  release: BUILD_SHA ? { name: BUILD_SHA } : undefined,
  // Same-origin tunnel. MiniPay's WebView drops calls to ingest.sentry.io.
  tunnelRoute: "/monitoring",
  silent: true,
  telemetry: false,
  widenClientFileUpload: false,
  sourcemaps: {
    deleteSourcemapsAfterUpload: false,
  },
  webpack: {
    automaticVercelMonitors: false,
    treeshake: {
      removeDebugLogging: true,
    },
  },
});
