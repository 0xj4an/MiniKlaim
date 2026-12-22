import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();
import postgres from "postgres";
import { createLogger } from "../lib/logger";
import { deletePlayer, isDeletableAddress } from "../lib/privacy/deletePlayer";

const log = createLogger("script:delete-player");

/**
 * Delete one player on request, across every linked wallet (see
 * lib/privacy/deletePlayer.ts for what goes and what stays).
 *
 * Dry run by default: prints what would be deleted and kept, and why a real
 * run would be refused. Each real run needs the owner's OK.
 *
 * Run:  npx tsx scripts/delete-player.ts <address>
 *       npx tsx scripts/delete-player.ts <address> --execute [--allow-open]
 * Env:  DATABASE_URL.
 *
 * Not covered here, do by hand after a real run: the PostHog person
 * (Analytics), Sentry events (SRE), and the support mail thread.
 */
async function main() {
  const args = process.argv.slice(2);
  const address = args.find((a) => !a.startsWith("--"));
  const execute = args.includes("--execute");
  const allowOpen = args.includes("--allow-open");
  if (!address || !isDeletableAddress(address)) {
    log.error("usage: delete-player <0x address> [--execute] [--allow-open]");
    process.exit(2);
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    log.error("DATABASE_URL not set");
    process.exit(1);
  }
  const sql = postgres(url, { max: 1, prepare: false });
  try {
    const res = await deletePlayer(sql, address, { execute, allowOpen });
    log.info(execute ? "deleted" : "plan (pass --execute to delete)", {
      addresses: res.plan.addresses,
      playerId: res.plan.playerId,
      usernames: res.plan.usernames,
      remove: res.plan.remove,
      keep: res.plan.keep,
      blockers: res.plan.blockers,
      ...(execute ? { deleted: res.deleted } : {}),
    });
    if (!execute && res.plan.blockers.length > 0) {
      log.warn("a real run would be refused; --allow-open overrides, with the owner's OK");
    }
    log.info("still to do by hand: PostHog person (Analytics), Sentry (SRE), support mail thread");
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  log.error("delete-player failed", { error: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
