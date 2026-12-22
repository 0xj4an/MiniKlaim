/**
 * Run ids are postgres uuids (runs.id, defaultRandom). A path like
 * /api/runs/999999/voucher used to reach `eq(runs.id, id)` and throw
 * `invalid input syntax for type uuid`, an unhandled 500 and a new Sentry
 * issue per probe (B027, MINIKLAIM-30/31). The middleware answers 400 first.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRunId(id: unknown): id is string {
  return typeof id === "string" && UUID_RE.test(id);
}

const RUN_PATH_RE = /^\/api\/runs\/([^/]+)(?:\/|$)/;

/** True when the path names a run (/api/runs/<id>/...) and <id> is not a uuid. */
export function hasBadRunId(pathname: string): boolean {
  const m = RUN_PATH_RE.exec(pathname);
  if (!m) return false;
  let seg: string;
  try {
    seg = decodeURIComponent(m[1]);
  } catch {
    return true;
  }
  return !isRunId(seg);
}
