import { and, desc, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { runs } from "@/lib/db/schema";

/** An IANA zone this runtime knows, or null. */
export function validTimeZone(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return raw;
  } catch {
    return null;
  }
}

/**
 * The zone a player's days are counted in for the mission check before an
 * entry: the device's (sent by the card), else the zone of their latest run,
 * else null, which counts in UTC.
 */
export async function playerTimeZone(fromDevice: unknown, wallets: readonly string[]): Promise<string | null> {
  const device = validTimeZone(fromDevice);
  if (device) return device;
  if (wallets.length === 0) return null;
  const [last] = await db
    .select({ timeZone: runs.timeZone })
    .from(runs)
    .where(and(inArray(runs.userAddress, wallets.map((w) => w.toLowerCase())), isNotNull(runs.timeZone)))
    .orderBy(desc(runs.startedAt))
    .limit(1)
    .catch(() => []);
  return validTimeZone(last?.timeZone);
}
