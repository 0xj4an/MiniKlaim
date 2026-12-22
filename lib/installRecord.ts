import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

/** Remember the phone a player was last seen on (crew same-device hold). */
export async function recordInstall(playerId: string, hash: string | null): Promise<void> {
  if (!hash) return;
  await db.execute(sql`
    UPDATE players SET install_hash = ${hash}
    WHERE id::text = ${playerId} AND install_hash IS DISTINCT FROM ${hash}`);
}
