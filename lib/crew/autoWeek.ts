import { CREW_PUBLIC_FROM } from "@/lib/crew/publicGate";
import { crewWeekOf } from "@/lib/crew/rules";
import { createLogger } from "@/lib/logger";

const log = createLogger("crew:auto-week");
const DAY = 86_400_000;

/** The first week stored on its own: the first public crew week. */
export const FIRST_AUTO_WEEK = crewWeekOf(CREW_PUBLIC_FROM);
/** How long after a failed store the next crew read tries again. */
export const RETRY_MS = 5 * 60_000;
/**
 * Wait after Monday 00:00Z before storing, as the free track does: a run that
 * ended on Sunday night can still be uploading.
 */
export const STORE_GRACE_MS = 15 * 60_000;

type StoreResult = { ok: true; crews: number } | { reason: string };
type Store = (week: string, now: Date) => Promise<StoreResult>;

let stored: string | null = null;
let running: Promise<void> | null = null;
let retryAt = 0;

/** The week that closed at the last Monday 00:00Z before `now`. */
export function lastClosedWeek(now: Date): string {
  return crewWeekOf(new Date(new Date(`${crewWeekOf(now)}T00:00:00Z`).getTime() - DAY));
}

/**
 * Store last week's crew figures the first time a crew is read after Monday
 * 00:15Z (STORE_GRACE_MS), as the leagues close their week (B080), so nobody
 * has to run `crew:week --write`. writeCrewWeek writes a week once (crew_weeks
 * is keyed by week), so two servers or two requests at once cannot store it
 * twice.
 * A failure is logged and tried again by a read RETRY_MS later. Never throws:
 * a crew read must not fail because the store did. The review is unchanged:
 * Trust and Safety signs off and `crew:review --write` publishes the week.
 */
export function ensureCrewWeek(now: Date = new Date(), store?: Store): Promise<void> {
  const week = lastClosedWeek(now);
  if (week < FIRST_AUTO_WEEK || stored === week) return Promise.resolve();
  const closedAt = new Date(`${crewWeekOf(now)}T00:00:00Z`).getTime();
  if (now.getTime() < closedAt + STORE_GRACE_MS) return Promise.resolve();
  if (running) return running;
  if (now.getTime() < retryAt) return Promise.resolve();
  running = (async () => {
    try {
      const write = store ?? (await import("@/lib/crew/snapshot")).writeCrewWeek;
      const res = await write(week, now);
      if ("ok" in res) log.info("crew week stored", { week, crews: res.crews });
      stored = week;
      retryAt = 0;
    } catch (err) {
      retryAt = now.getTime() + RETRY_MS;
      log.error("crew week not stored, next crew read retries", {
        week,
        retryAfter: new Date(retryAt).toISOString(),
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Tests only: forget what this process stored. */
export function resetCrewWeekForTests(): void {
  stored = null;
  running = null;
  retryAt = 0;
}
