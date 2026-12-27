/**
 * The player's free claims for today are used up (B030). The relayer mints
 * at most a set number of blocks per player in 24 h; past that a claim tap
 * only gets 429 daily_cap. The claim screen reads this and stops offering
 * the claim: it says when free claims come back and that the backlog puts
 * the blocks on-chain by itself.
 */
export type ClaimCap = {
  /** When the oldest of today's sponsored blocks leave the 24 h window. */
  freesAt: string | null;
  /** When the backlog pass mints this run by itself. */
  autoMintAt: string | null;
};

/** A sponsor-mint 429 body that says the daily cap, or null for anything else. */
export function capFromRefusal(status: number, body: unknown): ClaimCap | null {
  if (status !== 429 || !body || typeof body !== "object") return null;
  const b = body as { reason?: unknown; freesAt?: unknown; autoMintAt?: unknown };
  if (b.reason !== "daily_cap") return null;
  return {
    freesAt: typeof b.freesAt === "string" ? b.freesAt : null,
    autoMintAt: typeof b.autoMintAt === "string" ? b.autoMintAt : null,
  };
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * A moment in the phone's own time zone, the way the cap card shows it:
 * "today 3:40 PM", "tomorrow 9:05 AM", else "Tue 29 Dec, 3:40 PM".
 * Null for a missing or unreadable time; "soon" once it is in the past (the
 * backlog runs every few minutes, so a passed time means any moment now).
 */
export function capWhen(
  iso: string | null,
  locale: "es" | "en",
  now: Date,
  words: { today: string; tomorrow: string; soon: string },
  timeZone?: string,
): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  if (at.getTime() <= now.getTime()) return words.soon;
  const tag = locale === "es" ? "es-CO" : "en-US";
  const time = new Intl.DateTimeFormat(tag, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(at);
  // Compare calendar days in the same zone the time is printed in.
  const inZone = (d: Date) =>
    timeZone ? new Date(d.toLocaleString("en-US", { timeZone })) : d;
  const atZ = inZone(at);
  const nowZ = inZone(now);
  if (sameLocalDay(atZ, nowZ)) return `${words.today} ${time}`;
  const tomorrow = new Date(nowZ);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameLocalDay(atZ, tomorrow)) return `${words.tomorrow} ${time}`;
  const day = new Intl.DateTimeFormat(tag, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone,
  }).format(at);
  return `${day}, ${time}`;
}
