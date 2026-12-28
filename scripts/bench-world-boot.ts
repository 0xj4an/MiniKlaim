import { spawnSync } from "node:child_process";
import { PerformanceObserver } from "node:perf_hooks";
import { latLngToCell } from "h3-js";
import postgres from "postgres";

/**
 * The boot read of the world map at production size, on a throwaway
 * database: what a container fresh from a deploy does before /api/ready.
 * Counts only, nothing from production: synthetic res-12 blocks around
 * made-up cities, shaped like the table on 28 Dec 2026 (1,222,801 blocks,
 * 3,707 owners).
 *
 *   BENCH_DATABASE_URL=postgresql://... npx tsx scripts/bench-world-boot.ts
 *     [--blocks 1222801] [--owners 3707] [--after 30]
 *
 * The database must have the migrations applied and an empty `hexes`
 * table (or exactly --blocks rows from an earlier run, which are reused);
 * anything else is refused, so it never touches a real table. The
 * measurement runs in a fresh process, as a boot does. It prints one JSON
 * line and exits 2 when a stall after the container would be ready is
 * over 2 s, the Engineering Lead's bar, or when the first leaderboard call
 * after ready takes 1 s or more.
 */

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const BLOCKS = arg("--blocks", 1_222_801);
const OWNERS = arg("--owners", 3_707);
const AFTER_S = arg("--after", 30);
const CITIES = 1_900;
const STALL_BAR_MS = 2_000;
const LEADERBOARD_BAR_MS = 1_000;

const owner = (i: number) => `0x${i.toString(16).padStart(40, "0")}`;

async function seed(url: string): Promise<void> {
  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from hexes`;
    if (n === BLOCKS) return;
    if (n !== 0) throw new Error(`hexes has ${n} rows: use an empty throwaway database`);
    let seedState = 42;
    const rnd = () =>
      (seedState = (Math.imul(seedState, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    // A few big cities and many small ones, as in the real table.
    const cities = Array.from({ length: CITIES }, () => ({
      lat: rnd() * 120 - 50,
      lng: rnd() * 340 - 170,
      w: 0.05 + rnd() ** 3,
    }));
    const cum: number[] = [];
    let total = 0;
    for (const c of cities) cum.push((total += c.w));
    const pick = () => {
      const r = rnd() * total;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (cum[m] < r) lo = m + 1;
        else hi = m;
      }
      return cities[lo];
    };

    const users = Array.from({ length: OWNERS }, (_, i) => owner(i));
    await sql`insert into users ${sql(users.map((address) => ({ address })))} on conflict do nothing`;
    const seen = new Set<string>();
    const out = await sql`copy hexes (h3_id, owner_address) from stdin`.writable();
    let lines = "";
    while (seen.size < BLOCKS) {
      const c = pick();
      const id = latLngToCell(c.lat + (rnd() - 0.5) * 0.3, c.lng + (rnd() - 0.5) * 0.3, 12);
      if (seen.has(id)) continue;
      seen.add(id);
      lines += `${id}\t${owner(Math.floor(rnd() ** 2 * OWNERS))}\n`;
      if (lines.length > 1 << 20) {
        if (!out.write(lines)) await new Promise((r) => out.once("drain", r));
        lines = "";
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.once("error", reject);
      out.end(lines, () => resolve());
    });
    await sql`analyze hexes`;
  } finally {
    await sql.end();
  }
}

async function measure(): Promise<void> {
  let gcMs = 0;
  let gcMaxMs = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      gcMs += e.duration;
      gcMaxMs = Math.max(gcMaxMs, e.duration);
    }
  }).observe({ entryTypes: ["gc"] });
  // The longest gap between ticks of a 50 ms timer is the longest stall.
  let last = performance.now();
  let stallMs = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    stallMs = Math.max(stallMs, now - last - 50);
    last = now;
  }, 50);

  const { warmWorldList, worldListWarm } = await import("@/lib/map/worldList");
  // Loaded first, as in a built server: under tsx a first import is a
  // compile, which would show up as a stall of the warm.
  await import("@/lib/leaderboardPage");
  // A second copy of the page module, as a production build has one per
  // server chunk: the route reads this copy while the warm filled the
  // first. Its first call must be served from what the warm built.
  const routeCopy = (await import(
    "../lib/leaderboardPage.ts?route-copy" as string
  )) as typeof import("@/lib/leaderboardPage");
  stallMs = 0;
  const cpu = process.cpuUsage();
  const started = performance.now();
  await warmWorldList();
  const readyMs = performance.now() - started;
  const used = process.cpuUsage(cpu);
  const boot = {
    ready: worldListWarm(),
    readyMs: Math.round(readyMs),
    cpuMs: Math.round((used.user + used.system) / 1000),
    maxStallMs: Math.round(stallMs),
    gcMs: Math.round(gcMs),
    gcMaxMs: Math.round(gcMaxMs),
    heapMb: Math.round(process.memoryUsage().heapUsed / 1e6),
  };

  const lbStarted = performance.now();
  await routeCopy.getLeaderboardTop();
  const firstLeaderboardMs = Math.round(performance.now() - lbStarted);

  // What players would feel: the minutes after the container is ready.
  // One tick first, so the last pause of the warm is counted with the warm.
  await new Promise((r) => setTimeout(r, 60));
  boot.maxStallMs = Math.max(boot.maxStallMs, Math.round(stallMs));
  stallMs = 0;
  gcMs = 0;
  gcMaxMs = 0;
  await new Promise((r) => setTimeout(r, AFTER_S * 1000));
  clearInterval(tick);
  const after = {
    seconds: AFTER_S,
    maxStallMs: Math.round(stallMs),
    gcMs: Math.round(gcMs),
    gcMaxMs: Math.round(gcMaxMs),
  };
  console.log(
    JSON.stringify({ blocks: BLOCKS, owners: OWNERS, boot, firstLeaderboardMs, after }),
  );
  const ok =
    boot.ready && after.maxStallMs <= STALL_BAR_MS && firstLeaderboardMs < LEADERBOARD_BAR_MS;
  process.exit(ok ? 0 : 2);
}

async function main() {
  if (process.argv.includes("--measure")) return measure();
  const url = process.env.BENCH_DATABASE_URL;
  if (!url) throw new Error("BENCH_DATABASE_URL is not set");
  await seed(url);
  const child = spawnSync(
    process.execPath,
    [...process.execArgv, ...process.argv.slice(1), "--measure"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: ["ignore", "inherit", "inherit"] },
  );
  process.exit(child.status ?? 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
