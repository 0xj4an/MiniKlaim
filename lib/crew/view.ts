/**
 * Crew v1 (B016) on the client: the shapes of GET /api/crew and
 * GET /api/crews/leaderboard (contract: Backend, 2026-12-22) and the small
 * pure helpers the /me card, the /stats board and the invite pieces share.
 * No React here, so the rules are tested without a browser.
 */

export type CrewMember = {
  /** Username, or null for a player with no name yet ("a runner"). */
  name: string | null;
  joinedAt: string;
  counted: boolean;
  countedAt: string | null;
  memberDays: number;
  weekBlocks: number;
  lifetimeBlocks: number;
};

export type OwnCrew = {
  /** Monday of the week the score is for, YYYY-MM-DD. */
  week: string;
  score: number;
  /** Live rank this week, private to the recruiter. Null at score 0. */
  rank: number | null;
  /** How many crews scored this week. */
  crews: number;
  invited: number;
  counted: number;
  pending: number;
  /** Held for a check. The reason never reaches the client. */
  underReview: boolean;
  members: CrewMember[];
};

export type MemberOf = {
  /** The recruiter's username, or null when they have none yet. */
  recruiter: string | null;
  counted: boolean;
  memberDays: number;
};

export type CrewResponse = {
  crew: OwnCrew | null;
  memberOf: MemberOf | null;
};

export type TopCrew = { rank: number; name: string; size: number; score: number };

export type CrewBoard = { week: string | null; crews: TopCrew[] };

/**
 * The counting rule, equal to Backend's lib/crew/rules.ts (COUNT_DAYS,
 * COUNT_WINDOW_DAYS): a recruit counts after 3 different days played within
 * 14 days of joining. The copy reads these, so it cannot drift from the rule.
 */
export const COUNT_DAYS = 3;
export const COUNT_WINDOW_DAYS = 14;

/** Fill {days} and {weeks} in a crew rule sentence. */
export function withCountRule(text: string): string {
  return text
    .replace("{days}", String(COUNT_DAYS))
    .replace("{weeks}", String(COUNT_WINDOW_DAYS / 7));
}

/**
 * What the /me card shows:
 * - hidden: crews are not open for this player (404 launch gate, 403 no
 *   proof, a failed fetch), so nothing is drawn at all;
 * - empty: open, but the player has no crew and joined none: the invite ask;
 * - crew / member: the recruiter's card, or the recruit's line, or both.
 */
export type CrewCardView =
  | { kind: "hidden" }
  | { kind: "empty" }
  | { kind: "crew"; crew: OwnCrew; memberOf: MemberOf | null }
  | { kind: "member"; memberOf: MemberOf };

export function crewCardView(data: CrewResponse | null): CrewCardView {
  if (!data) return { kind: "hidden" };
  if (data.crew) return { kind: "crew", crew: data.crew, memberOf: data.memberOf };
  if (data.memberOf) return { kind: "member", memberOf: data.memberOf };
  return { kind: "empty" };
}

/**
 * Members in the order the card lists them: counted first (the ones that
 * score), then by blocks this week, then the newest. Stable for equal rows.
 */
export function sortMembers(members: CrewMember[]): CrewMember[] {
  return members
    .map((m, i) => ({ m, i }))
    .sort(
      (a, b) =>
        Number(b.m.counted) - Number(a.m.counted) ||
        b.m.weekBlocks - a.m.weekBlocks ||
        b.m.joinedAt.localeCompare(a.m.joinedAt) ||
        a.i - b.i,
    )
    .map(({ m }) => m);
}

/**
 * The invite link: the crew's own page, carrying the ref. The page's preview
 * image is the crew card (app/c/[username]/opengraph-image). `src` is added
 * by the share helpers (withSrc), per path.
 */
export function crewInviteUrl(origin: string, username: string): string {
  const name = encodeURIComponent(username.toLowerCase());
  return `${origin}/c/${name}?ref=${name}`;
}

/** Narrow an unknown JSON body to CrewResponse, or null when it does not fit. */
export function parseCrewResponse(body: unknown): CrewResponse | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Partial<CrewResponse>;
  if (!("crew" in b) || !("memberOf" in b)) return null;
  const crew = b.crew;
  if (crew !== null && (typeof crew !== "object" || !Array.isArray(crew.members))) {
    return null;
  }
  const memberOf = b.memberOf;
  if (
    memberOf !== null &&
    (typeof memberOf !== "object" ||
      (memberOf.recruiter !== null && typeof memberOf.recruiter !== "string"))
  ) {
    return null;
  }
  return { crew: crew ?? null, memberOf: memberOf ?? null };
}

/** Narrow the board body; a missing or odd body is an empty board. */
export function parseCrewBoard(body: unknown): CrewBoard {
  if (!body || typeof body !== "object") return { week: null, crews: [] };
  const b = body as Partial<CrewBoard>;
  const crews = Array.isArray(b.crews)
    ? b.crews.filter(
        (c): c is TopCrew =>
          !!c &&
          typeof c.name === "string" &&
          typeof c.rank === "number" &&
          typeof c.score === "number" &&
          typeof c.size === "number",
      )
    : [];
  return { week: typeof b.week === "string" ? b.week : null, crews };
}

/**
 * When crews open to everyone: Backend's CREW_PUBLIC_FROM (B016 contract,
 * opened 2026-12-21 00:00Z by the owner), kept equal here. Before it the API answers
 * 404 to anyone but preview wallets, and the public invite page sends its
 * visitors to the player's profile instead (same ?ref=, so the referral
 * still counts). The page cannot know a preview wallet, so it uses the date.
 */
export const CREW_PUBLIC_FROM = Date.parse("2026-12-21T00:00:00Z");

export function crewsPublic(now: number): boolean {
  return now >= CREW_PUBLIC_FROM;
}

/**
 * Whether Home shows Invite next to Capture (B016-share-3). Only from the
 * first finished run: a player who has never run sees Capture alone, full
 * width, since the first session is for the map (49% never open it). A
 * player whose only run is still going has not finished one yet; while the
 * run count is unknown that case waits too, so the button does not appear
 * and vanish. The no-name case still applies after a run: Invite then opens
 * the name step.
 */
export function showHomeInvite({
  lastRunAt,
  hasActiveRun,
  totalRuns,
}: {
  lastRunAt: string | null | undefined;
  hasActiveRun: boolean;
  /** null while the player's stats load. */
  totalRuns: number | null;
}): boolean {
  if (!lastRunAt) return false;
  if (hasActiveRun) return totalRuns !== null && totalRuns > 1;
  return true;
}
