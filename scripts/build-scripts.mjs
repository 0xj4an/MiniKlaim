// Bundles the scripts that run on a schedule into dist/, so a pass starts in
// about a second instead of paying tsx's startup on every run.
//
// The settle loop (miniklaim-challenges) runs `npm run challenges:settle`
// every ~5.5 minutes. Under tsx each pass spent 15-50 s compiling the
// script and its lib/ imports at 0.8-1.8 cores before ~3 s of real work
// (measured 24 Dec 2026), competing with the web containers for CPU.
//
// Only our own code is bundled: every package stays an import resolved from
// node_modules at run time, so the bundle uses exactly what the app uses.
// esbuild comes from tsx's own dependency, which ships in the image anyway.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const tsxDir = dirname(require.resolve("tsx/package.json"));
const esbuild = await import(
  createRequire(join(tsxDir, "package.json")).resolve("esbuild")
);

await esbuild.build({
  absWorkingDir: root,
  entryPoints: { challenges: "scripts/challenges.ts" },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  packages: "external",
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: "inline",
  tsconfig: "tsconfig.json",
  logLevel: "warning",
});
console.log("built dist/challenges.mjs");
