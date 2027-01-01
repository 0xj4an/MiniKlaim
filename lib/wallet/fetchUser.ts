import { queuedFetch } from "@/lib/client/apiQueue";
import type { User } from "@/lib/wallet/useUser";

/**
 * Where the player's profile stands on this phone.
 * - idle: no wallet connected, nothing asked.
 * - loading: asked, no answer yet.
 * - known: the server answered; user is the player, or null for a new wallet.
 * - unknown: the server never answered (timed out three times, offline).
 *   The player may well have a name, so nothing may treat this as "new".
 */
export type UserStatus = "idle" | "loading" | "known" | "unknown";

export type FetchUserResult = { status: "known"; user: User | null } | { status: "unknown"; error: string };

/** Asks made for one load: the first plus two more after a 503. */
export const USER_FETCH_TRIES = 3;
export const USER_RETRY_DELAY_MS = 3_000;

/**
 * Load the player for a wallet. A 503 means the server ran out of time, not
 * that there is no player: it is asked again, and if it never answers the
 * result is "unknown", never { user: null } (that offered a first name to a
 * named player).
 */
export async function fetchUser(
  address: string,
  chainKey: string,
  deps: {
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    cancelled?: () => boolean;
  } = {},
): Promise<FetchUserResult> {
  // The first screen needs the player: straight into the read line (B108).
  const doFetch =
    deps.fetchImpl ??
    ((input, init) => queuedFetch(String(input), init, { priority: "first" }));
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const url = `/api/users/${address.toLowerCase()}?chain=${chainKey}`;
  try {
    let res = await doFetch(url);
    for (let i = 1; res.status === 503 && i < USER_FETCH_TRIES && !deps.cancelled?.(); i++) {
      await sleep(USER_RETRY_DELAY_MS);
      res = await doFetch(url);
    }
    if (!res.ok) return { status: "unknown", error: `status ${res.status}` };
    const data = (await res.json()) as { user?: User | null };
    if (!data || !("user" in data)) return { status: "unknown", error: "bad answer" };
    return { status: "known", user: data.user ?? null };
  } catch (e) {
    return { status: "unknown", error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Whether to ask this player to pick a first name. Only once the server said
 * the wallet has none: while loading or when the answer never came, a named
 * player must not see "Choose your name".
 */
/**
 * "Who invited you?" can be answered: the server's flag, or a wallet the
 * server knows nothing about yet (no row; Backend counts it as open). The
 * profile is not read again after the owner key creates the row, so
 * waiting for the flag hid the field on a new wallet's first visit (QA 874).
 */
export function inviteCodeOpen(status: UserStatus, user: User | null): boolean {
  if (status !== "known") return false;
  return user === null || user.inviteCodeOpen === true;
}

/**
 * The user kept after a name save. The name route may answer without
 * lastRunAt or inviteCodeOpen, so keep the loaded values. With no flag from
 * either, the invite link stays hidden rather than guessed open: a link that
 * then fails is worse than none.
 */
export function afterNameSave(prev: User | null, saved: User): User {
  return {
    ...saved,
    lastRunAt: saved.lastRunAt ?? prev?.lastRunAt ?? null,
    inviteCodeOpen: saved.inviteCodeOpen ?? prev?.inviteCodeOpen ?? false,
  };
}

export function needsFirstName(status: UserStatus, user: User | null): boolean {
  return status === "known" && !user?.username;
}
