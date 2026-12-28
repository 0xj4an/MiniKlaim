/**
 * Who sent a new player here: the `?ref=<username>` that shared /r and /p
 * links carry. Kept on the device until the player has a wallet, then sent
 * once to the server, which records it only for a player with no runs yet.
 * Attribution only: nobody is rewarded for it.
 *
 * The first ref seen wins for 7 days, so a later link does not take the
 * credit from the one that brought the player in. Seven, not thirty: the
 * server refuses a click older than that (crew rules, B016).
 */
export const REF_KEY = "miniklaim.ref";
export const REF_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Same shape the username route accepts, case folded. */
const REF_RE = /^[a-z0-9_]{3,20}$/;

/**
 * Where the shared link was posted: X, WhatsApp, Facebook, Telegram, a
 * copied link, or anything else (the system share sheet).
 */
export type RefSrc = "x" | "wa" | "fb" | "tg" | "copy" | "other";
const SRCS: readonly RefSrc[] = ["x", "wa", "fb", "tg", "copy", "other"];

function toSrc(raw: unknown): RefSrc {
  return typeof raw === "string" && (SRCS as readonly string[]).includes(raw)
    ? (raw as RefSrc)
    : "other";
}

type Stored = { ref: string; src: RefSrc; at: number };

/** A ref ready to send: who shared, where, and when the link was opened. */
export type RefVisit = { ref: string; src: RefSrc; clickedAt: string };

export type Incoming = { ref: string; src: RefSrc };

export function parseRef(search: string): string | null {
  const raw = new URLSearchParams(search).get("ref");
  if (!raw) return null;
  const ref = raw.trim().toLowerCase();
  return REF_RE.test(ref) ? ref : null;
}

/** The ref and its `?src=`; an unknown or missing src counts as "other". */
export function parseIncoming(search: string): Incoming | null {
  const ref = parseRef(search);
  if (!ref) return null;
  const raw = new URLSearchParams(search).get("src");
  return { ref, src: toSrc(raw?.trim().toLowerCase()) };
}

function read(stored: string | null): Stored | null {
  if (!stored) return null;
  try {
    const v = JSON.parse(stored) as Partial<Stored>;
    if (typeof v.ref !== "string" || typeof v.at !== "number") return null;
    // Refs stored before src existed read as "other".
    return REF_RE.test(v.ref) ? { ref: v.ref, src: toSrc(v.src), at: v.at } : null;
  } catch {
    return null;
  }
}

/** The stored visit, unless it is older than 30 days. */
export function activeVisit(stored: string | null, now: number): RefVisit | null {
  const v = read(stored);
  if (!v || now - v.at >= REF_TTL_MS) return null;
  return { ref: v.ref, src: v.src, clickedAt: new Date(v.at).toISOString() };
}

/** The stored ref, unless it is older than 30 days. */
export function activeRef(stored: string | null, now: number): string | null {
  return activeVisit(stored, now)?.ref ?? null;
}

/** What to store after seeing `incoming`; null means leave storage alone. */
export function nextStored(
  stored: string | null,
  incoming: Incoming | null,
  now: number,
): string | null {
  if (!incoming || activeRef(stored, now)) return null;
  return JSON.stringify({
    ref: incoming.ref,
    src: incoming.src,
    at: now,
  } satisfies Stored);
}

/** A shared page URL with the sharer's username as ref. */
export function withRef(url: string, ref: string | null): string {
  if (!ref) return url;
  const u = new URL(url);
  u.searchParams.set("ref", ref);
  return u.toString();
}

/**
 * Tags a shared link with where it is being posted. Links with no ref get it
 * too: a player with no name shares /r/<id> with no ref (their first run
 * included), and without src the referral_landing_viewed event could not say
 * where those visitors came from (QA on #711). src alone names the channel,
 * never the sharer, and is not stored as a ref (parseIncoming needs a ref).
 */
export function withSrc(url: string, src: RefSrc): string {
  const u = new URL(url);
  u.searchParams.set("src", src);
  return u.toString();
}

/**
 * Marks a page URL as handed over from another browser to MiniPay, so the
 * app can count the opens that arrive (`minipay_handoff_opened`). A URL
 * parameter only: nothing is stored.
 */
export const HANDOFF_VIA = "handoff";

export function withHandoff(url: string): string {
  const u = new URL(url);
  u.searchParams.set("via", HANDOFF_VIA);
  return u.toString();
}

/** The page was opened through a handoff link (`?via=handoff`). */
export function isHandoff(search: string): boolean {
  return new URLSearchParams(search).get("via") === HANDOFF_VIA;
}

/** The same URL without `via`, so a reload or a shared copy is not counted again. */
export function withoutHandoff(url: string): string {
  const u = new URL(url);
  u.searchParams.delete("via");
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
      parseIncoming(window.location.search),
      Date.now(),
    );
    if (next) localStorage.setItem(REF_KEY, next);
  } catch {
    // No storage (private mode): the ref is lost, nothing else breaks.
  }
}

export function pendingRef(): RefVisit | null {
  try {
    return activeVisit(localStorage.getItem(REF_KEY), Date.now());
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
