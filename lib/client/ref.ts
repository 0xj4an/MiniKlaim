/**
 * Who sent a new player here: the `?ref=<username>` that shared /r and /p
 * links carry. Kept on the device until the player has a wallet, then sent
 * once to the server, which records it only for a player with no runs yet.
 * Attribution only: nobody is rewarded for it.
 *
 * The first ref seen wins for 30 days, so a later link does not take the
 * credit from the one that brought the player in.
 */
export const REF_KEY = "miniklaim.ref";
export const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Same shape the username route accepts, case folded. */
const REF_RE = /^[a-z0-9_]{3,20}$/;

type Stored = { ref: string; at: number };

export function parseRef(search: string): string | null {
  const raw = new URLSearchParams(search).get("ref");
  if (!raw) return null;
  const ref = raw.trim().toLowerCase();
  return REF_RE.test(ref) ? ref : null;
}

function read(stored: string | null): Stored | null {
  if (!stored) return null;
  try {
    const v = JSON.parse(stored) as Partial<Stored>;
    if (typeof v.ref !== "string" || typeof v.at !== "number") return null;
    return REF_RE.test(v.ref) ? { ref: v.ref, at: v.at } : null;
  } catch {
    return null;
  }
}

/** The stored ref, unless it is older than 30 days. */
export function activeRef(stored: string | null, now: number): string | null {
  const v = read(stored);
  return v && now - v.at < REF_TTL_MS ? v.ref : null;
}

/** What to store after seeing `incoming`; null means leave storage alone. */
export function nextStored(
  stored: string | null,
  incoming: string | null,
  now: number,
): string | null {
  if (!incoming || activeRef(stored, now)) return null;
  return JSON.stringify({ ref: incoming, at: now } satisfies Stored);
}

/** A shared page URL with the sharer's username as ref. */
export function withRef(url: string, ref: string | null): string {
  if (!ref) return url;
  const u = new URL(url);
  u.searchParams.set("ref", ref);
  return u.toString();
}

/** Opens `url` inside MiniPay (its in-app browser) from any other browser. */
export function minipayBrowseUrl(url: string): string {
  return `https://link.minipay.xyz/browse?url=${encodeURIComponent(url)}`;
}

export function captureRef(): void {
  try {
    const next = nextStored(
      localStorage.getItem(REF_KEY),
      parseRef(window.location.search),
      Date.now(),
    );
    if (next) localStorage.setItem(REF_KEY, next);
  } catch {
    // No storage (private mode): the ref is lost, nothing else breaks.
  }
}

export function pendingRef(): string | null {
  try {
    return activeRef(localStorage.getItem(REF_KEY), Date.now());
  } catch {
    return null;
  }
}

export function clearRef(): void {
  try {
    localStorage.removeItem(REF_KEY);
  } catch {
    // Nothing stored to drop.
  }
}
