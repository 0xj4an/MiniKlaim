import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Address } from "viem";
import { challenges, freeTrackCompletions, freeTrackWeeks } from "../lib/db/schema";
import { completersOf, writeWeek } from "../lib/freeTrack/store";
import { countsForFreeTrack, FREE_TRACK_BUILD_GRACE_MS, readyToBuild } from "../lib/freeTrack/rules";
import { onchainBadgeIdsHeldOrThrow } from "../lib/onchain/badges";

/**
 * B060 free weekly track (planes/B060-free-weekly.md).
 *
 *   npx tsx scripts/free-track.ts status
 *   npx tsx scripts/free-track.ts build  <challengeId> [--execute]
 *   npx tsx scripts/free-track.ts review <challengeId> [--exclude 0xabc,<player id>] [--execute]
 *   npx tsx scripts/free-track.ts exclude <challengeId> --players 0xabc,<player id> [--execute]
 *
 * `build` lists the completers of a closed week; with --execute it writes
 * them (the settle loop does this by itself 15 minutes after the close).
 * `review` is the Wednesday mark: after Trust and Safety signed the week off,
 * Release sets reviewed_at, leaving out the players T&S flagged (by wallet or
 * player id). Badges 95-99 count a week only after it. `exclude` leaves a
 * player out of a week after its review, when something turns up later (a
 * badge already minted stays minted). Without --execute they only print.
 */

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL not set");
const client = postgres(url, { prepare: false, max: 2 });
const db = drizzle(client);

const [cmd, arg, ...rest] = process.argv.slice(2);
const args = [arg, ...rest];
const execute = args.includes("--execute");
function flag(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function load(id: string) {
  const [c] = await db.select().from(challenges).where(eq(challenges.id, id));
  if (!c) throw new Error(`no challenge ${id}`);
  return c;
}

async function status() {
  const weeks = await db.select().from(freeTrackWeeks).orderBy(freeTrackWeeks.builtAt);
  if (weeks.length === 0) console.log("no free week built yet");
  for (const w of weeks) {
    const [x] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(freeTrackCompletions)
      .where(and(eq(freeTrackCompletions.challengeId, w.challengeId), eq(freeTrackCompletions.excluded, true)));
    console.log(
      w.challengeId,
      `completers ${w.completers}`,
      `excluded ${x?.n ?? 0}`,
      w.reviewedAt ? `reviewed ${w.reviewedAt.toISOString()}` : "NOT reviewed",
    );
  }
}

async function build(id: string) {
  const c = await load(id);
  if (!countsForFreeTrack(c)) throw new Error(`${id} is not a free week (before w51 or no missions)`);
  if (!readyToBuild(c, new Date())) {
    // Runs that ended before the close can still be uploading (QA, #599).
    throw new Error(`${id} builds ${FREE_TRACK_BUILD_GRACE_MS / 60_000} minutes after its close, not before`);
  }
  const [built] = await db.select().from(freeTrackWeeks).where(eq(freeTrackWeeks.challengeId, id));
  if (built) return console.log(`${id} was already built at ${built.builtAt.toISOString()}; nothing to do`);
  const done = await completersOf(db, c, (w) => onchainBadgeIdsHeldOrThrow(w as Address));
  for (const p of done) console.log(p.key, p.wallets.join(","));
  console.log(`${done.length} completers`);
  if (!execute) return console.log("preview only; add --execute to write");
  await writeWeek(db, id, done);
  console.log("written");
}

/** The completers of a week that match the given wallets or player ids; throws on any that match nobody. */
async function matching(id: string, list: string | undefined) {
  const flagged = (list ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const rows = await db
    .select({ key: freeTrackCompletions.playerKey, wallets: freeTrackCompletions.wallets })
    .from(freeTrackCompletions)
    .where(eq(freeTrackCompletions.challengeId, id));
  const out = rows.filter((r) => flagged.includes(r.key) || r.wallets.some((x) => flagged.includes(x)));
  const unknown = flagged.filter((f) => !out.some((r) => r.key === f || r.wallets.includes(f)));
  if (unknown.length) throw new Error(`not completers of ${id}: ${unknown.join(", ")}`);
  return { rows, out };
}

async function exclude(id: string) {
  const { out } = await matching(id, flag("--players"));
  if (out.length === 0) throw new Error("name the players with --players");
  console.log(`${out.length} to leave out: ${out.map((r) => r.key).join(", ")}`);
  if (!execute) return console.log("preview only; add --execute to write");
  await db
    .update(freeTrackCompletions)
    .set({ excluded: true })
    .where(and(eq(freeTrackCompletions.challengeId, id), inArray(freeTrackCompletions.playerKey, out.map((r) => r.key))));
  console.log("excluded");
}

async function review(id: string) {
  const [w] = await db.select().from(freeTrackWeeks).where(eq(freeTrackWeeks.challengeId, id));
  if (!w) throw new Error(`${id} is not built yet`);
  if (w.reviewedAt) throw new Error(`${id} was already reviewed at ${w.reviewedAt.toISOString()}`);
  const { rows, out } = await matching(id, flag("--exclude"));
  console.log(`${rows.length} completers, ${out.length} left out: ${out.map((r) => r.key).join(", ") || "none"}`);
  if (!execute) return console.log("preview only; add --execute to mark the week reviewed");
  await db.transaction(async (tx) => {
    if (out.length) {
      await tx
        .update(freeTrackCompletions)
        .set({ excluded: true })
        .where(and(eq(freeTrackCompletions.challengeId, id), inArray(freeTrackCompletions.playerKey, out.map((r) => r.key))));
    }
    await tx.update(freeTrackWeeks).set({ reviewedAt: new Date() }).where(eq(freeTrackWeeks.challengeId, id));
  });
  console.log("reviewed");
}

async function main() {
  switch (cmd) {
    case "status":
      return status();
    case "build":
      return build(arg);
    case "review":
      return review(arg);
    case "exclude":
      return exclude(arg);
    default:
      console.log("usage: status | build <id> [--execute] | review <id> [--exclude a,b] [--execute] | exclude <id> --players a,b [--execute]");
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => client.end());
