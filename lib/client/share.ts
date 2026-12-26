import { withSrc } from "@/lib/client/ref";

/**
 * Share a caption to X, Facebook or Instagram from inside a wallet WebView.
 *
 * The old flow navigated to twitter:// / fb:// / instagram:// and then, 1.5 s
 * later, opened the web page. In the iOS MiniPay WebView the custom scheme
 * does nothing and the delayed window.open is no longer tied to the tap, so
 * WebKit blocks it: nothing happened at all (reported 11 Oct).
 *
 * Now, all inside the tap: copy the caption, open the web intent with
 * window.open, and if that is blocked use the system share sheet, which also
 * lists the installed X, Facebook and Instagram apps.
 */
export type ShareChannel = "x" | "facebook" | "instagram";
export type ShareMethod = "intent" | "sheet" | "copied" | "none";
/** How a one-to-one invite left the app (B016-share-2). */
export type InviteMethod = "whatsapp" | "sheet" | "copied" | "none";

/** The game's account on X, without the "@". */
export const X_HANDLE = "MiniKlaim";

/** Whether a caption already mentions the game's account on X. */
export function mentionsUs(text: string): boolean {
  return new RegExp(`@${X_HANDLE}\\b`, "i").test(text);
}

/**
 * Every post to X names the game's account (0xj4an, 23 Nov 2026). A caption
 * that already carries the mention goes as written; any other gets X's own
 * "via @MiniKlaim", so a new caption cannot forget it.
 */
export function shareIntentUrl(
  channel: Exclude<ShareChannel, "instagram">,
  text: string,
  url: string,
): string {
  if (channel === "x") {
    const via = mentionsUs(text) ? "" : `&via=${X_HANDLE}`;
    return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}${via}`;
  }
  return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}&quote=${encodeURIComponent(text)}`;
}

function openNow(href: string): boolean {
  try {
    // No "noopener" in features: with it window.open always returns null and
    // a blocked popup cannot be told apart from an opened one.
    const w = window.open(href, "_blank");
    if (w) {
      try {
        w.opener = null;
      } catch {
        // cross-origin already
      }
      return true;
    }
  } catch {
    // blocked
  }
  return false;
}

async function systemSheet(text: string, url: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !("share" in navigator)) return false;
  try {
    await navigator.share({ title: "MiniKlaim", text, url });
    return true;
  } catch (e) {
    // The player closed the sheet: that still counts as handled.
    return e instanceof DOMException && e.name === "AbortError";
  }
}

async function copy(caption: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(caption);
    return true;
  } catch {
    return false;
  }
}

/**
 * A link for one person, not a public post (crew invite, B016-share): the
 * system share sheet first, where WhatsApp, Telegram and SMS are; the
 * clipboard only when there is no sheet. In the MiniPay WebView the
 * clipboard fails silently, so copy-first meant 1 invite tap from 41 views
 * and nothing sent (2026-12-22). Must be called straight from the click
 * handler (no await before it): navigator.share needs the user gesture.
 */
export async function shareSheetOrCopy(
  text: string,
  url: string,
): Promise<Exclude<ShareMethod, "intent">> {
  if (await systemSheet(text, withSrc(url, "wa"))) return "sheet";
  return (await copy(`${text} ${withSrc(url, "other")}`)) ? "copied" : "none";
}

/** WhatsApp's own link: opens the app with the message ready, no contact picked. */
export function whatsappUrl(text: string, url: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
}

/**
 * A crew invite (B016-share-2). The MiniPay WebView on Android has no
 * navigator.share: in the 30 days to 2026-12-26 every Android invite and
 * Instagram share there fell through to the clipboard, while window.open to
 * X and Facebook opened every time. So where there is a share sheet (iOS) it
 * stays first, with every app the player has; without one the wa.me link
 * goes out by window.open, inside the tap; the clipboard is last. The sheet
 * marks the link src=other, since the player may pick any app there. Must be
 * called straight from the click handler (no await before it).
 */
export async function inviteByWhatsApp(text: string, url: string): Promise<InviteMethod> {
  if (hasShareSheet()) {
    if (await systemSheet(text, withSrc(url, "other"))) return "sheet";
  } else if (openNow(whatsappUrl(text, withSrc(url, "wa")))) {
    return "whatsapp";
  }
  return (await copy(`${text} ${withSrc(url, "other")}`)) ? "copied" : "none";
}

/** Whether this browser has a system share sheet at all. */
export function hasShareSheet(): boolean {
  return typeof navigator !== "undefined" && "share" in navigator;
}

/**
 * Must be called straight from the click handler (no await before it).
 * A ref link gets `src=` for the path that carried it: x or fb for the web
 * intent, wa for the system sheet (WhatsApp is where most of it goes),
 * other for a copied caption.
 */
export async function shareTo(
  channel: ShareChannel,
  text: string,
  url: string,
): Promise<ShareMethod> {
  if (channel !== "instagram") {
    const intentUrl = withSrc(url, channel === "x" ? "x" : "fb");
    // Open first: any await before window.open loses the user gesture.
    if (openNow(shareIntentUrl(channel, text, intentUrl))) {
      void copy(`${text} ${intentUrl}`);
      return "intent";
    }
  }
  // Instagram has no web share link; the sheet lists the app when installed.
  if (await systemSheet(text, withSrc(url, "wa"))) return "sheet";
  return (await copy(`${text} ${withSrc(url, "other")}`)) ? "copied" : "none";
}
