import { withDeadline } from "@/lib/deadline";
import { leagueBuildingNow } from "@/lib/league/read";

/** How long the Home render waits for the "building" answer before it goes on. */
export const LEAGUE_HINT_MS = 300;

/**
 * Whether Home should draw the "building" line on the first byte. Monday's
 * build window is also peak load, and weekBuilt only caches once the week is
 * built, so this read hits the database on every Home request then. It must
 * never hold the page: a slow or failed read answers false, which draws what
 * Home drew before (the card frame), and the client corrects it.
 */
export async function leagueBuildingHint(
  read: () => Promise<boolean> = leagueBuildingNow,
  ms = LEAGUE_HINT_MS,
): Promise<boolean> {
  try {
    return (await withDeadline(read(), ms)) === true;
  } catch {
    return false;
  }
}
