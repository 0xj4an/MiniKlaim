import "dotenv/config";
import { and, asc, gt, isNotNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { hexes, hexTokenHolders } from "../lib/db/schema";
import { createLogger } from "../lib/logger";
import { splitByToken } from "../lib/onchain/mintTokens";
import { recordHolders } from "../lib/onchain/mintV4";

/**
 * Fill hex_token_holders from the chain (Hexes v4, B116). For every block the
 * database marks as a token (hexes.token_at), read ownerOf and write who holds
 * it. Reads the chain only: no transaction, no key. Safe to run again: a row
 * whose holder is unchanged keeps its time, and a changed one is written with
 * an "unknown" time, so it never skips the NFT_STEAL_HOLD_DAYS wait.
 *
 * Run it twice: once after the proxy points at v4 and before HEXES_V4=on,
 * and again right after HEXES_V4=on. With the flag off, tokens/confirm writes
 * no holders, so NFTs minted between the first run and the flag have none
 * (Reviewer, PR 842); the second run fills them.
 *   npx tsx scripts/backfill-token-holders.ts            (celo)
 *   npx tsx scripts/backfill-token-holders.ts --dry-run  (counts only)
 */

const log = createLogger("script:backfill-token-holders");
const dryRun = process.argv.includes("--dry-run");
const CHUNK = 1000;

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  log.error("DATABASE_URL not set");
  process.exit(1);
}
const client = postgres(databaseUrl, { max: 1 });
const db = drizzle(client);

let after = "";
let seen = 0;
let written = 0;
let noToken = 0;
for (;;) {
  const rows = await db
    .select({ h3Id: hexes.h3Id })
    .from(hexes)
    .where(and(isNotNull(hexes.tokenAt), gt(hexes.h3Id, after)))
    .orderBy(asc(hexes.h3Id))
    .limit(CHUNK);
  if (rows.length === 0) break;
  after = rows[rows.length - 1].h3Id;
  seen += rows.length;
  const chain = await splitByToken(
    rows.map((r) => r.h3Id),
    "celo",
  );
  // Every row here has token_at, so a chunk with no token at all means the
  // reads failed (multicall turns an RPC error into per-call failures). Stop
  // instead of reporting "no NFTs" (QA, PR 842). Nothing of this chunk is
  // written; run the script again.
  if (chain.existing.length === 0) {
    log.error("chunk read no token at all: RPC failure? stopping", { seen, after });
    await client.end();
    process.exit(1);
  }
  noToken += chain.tokenless.length;
  if (!dryRun) {
    await recordHolders(
      db as never,
      chain.existing.map((e) => ({ h3: e.h3, holder: e.owner })),
      "unknown",
    );
  }
  written += chain.existing.length;
  log.info("chunk", { seen, holders: written, noToken, dryRun });
}

const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(hexTokenHolders);
log.info("done", { seen, holders: written, noToken, tableRows: count?.n ?? 0, dryRun });
await client.end();
