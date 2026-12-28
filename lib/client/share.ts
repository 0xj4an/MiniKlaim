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
/** Every way out of the run's share sheet; "sheet" is the system one. */
export type RunShareChannel = ShareChannel | "whatsapp" | "telegram" | "copy" | "sheet";
export type ShareMethod = "intent" | "sheet" | "copied" | "none";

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

/** Where our own invite sheet can send the link (B016-share-3). */
// No SMS: nothing shows an sms: link opens from the MiniPay WebView yet.
export type InviteDest = "wa" | "tg" | "x" | "fb" | "copy";
export const INVITE_DESTS: readonly InviteDest[] = ["wa", "tg", "x", "fb", "copy"];

/** WhatsApp's own link: opens the app with the message ready, no contact picked. */
export function whatsappUrl(text: string, url: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
}

/**
 * The link that opens one destination with the invite ready. `url` already
 * carries its src. Copy has no link: it goes to the clipboard.
 */
export function inviteDestUrl(dest: Exclude<InviteDest, "copy">, text: string, url: string): string {
  switch (dest) {
    case "wa":
      return whatsappUrl(text, url);
    case "tg":
      return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
    case "x":
      return shareIntentUrl("x", text, url);
    case "fb":
      return shareIntentUrl("facebook", text, url);
  }
}

/**
 * Starts a crew invite (B016-share-3). Chosen by what the browser can do,
 * not by its user agent: where navigator.share exists (iPhone and others)
 * the system sheet opens with every app the player has, and the link says
 * src=other since any app may carry it. Where it does not (the Android
 * MiniPay WebView) the answer is "picker": the caller opens our own sheet
 * of destinations. Must be called straight from the click handler (no await
 * before it): navigator.share needs the user gesture.
 */
export async function startInvite(text: string, url: string): Promise<"sheet" | "picker"> {
  if (hasShareSheet() && (await systemSheet(text, withSrc(url, "other")))) return "sheet";
  return "picker";
}

/**
 * One destination from our invite sheet, inside its own tap: the app opens
 * by window.open (the Android MiniPay WebView hands it to the app), or for
 * Copy the clipboard. Each link carries its own src; "none" means
 * window.open returned null (blocked), which the event records.
 */
export async function sendInvite(
  dest: InviteDest,
  text: string,
  url: string,
): Promise<"opened" | "copied" | "none"> {
  if (dest === "copy") return (await copy(`${text} ${withSrc(url, "copy")}`)) ? "copied" : "none";
  return openNow(inviteDestUrl(dest, text, withSrc(url, dest))) ? "opened" : "none";
}

/** Whether this browser has a system share sheet at all. */
export function hasShareSheet(): boolean {
  return typeof navigator !== "undefined" && "share" in navigator;
}

/** Whether this browser's share sheet takes the picture itself. */
export function canSharePicture(file: File): boolean {
  try {
    return typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * The run's picture alone to the system share sheet, with the text and link
 * on the clipboard. Alone on purpose: WebKit drops the file when text comes
 * with it (bug 251500), and Instagram is offered for pictures, not links.
 * If the sheet refuses the file, the text and link go to it instead.
 * `paste` says whether the text is really waiting on the clipboard.
 */
export async function sharePicture(
  file: File,
  text: string,
  url: string,
): Promise<{ method: ShareMethod; paste: boolean }> {
  try {
    // The sheet first and nothing awaited before it: it needs the tap.
    const sharing = navigator.share({ files: [file] });
    const copying = copy(`${text} ${withSrc(url, "other")}`);
    await sharing;
    return { method: "sheet", paste: await copying };
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      return { method: "sheet", paste: false };
    }
  }
  return { method: await shareTo("sheet", text, url), paste: false };
}

const SRC = { x: "x", facebook: "fb", whatsapp: "wa", telegram: "tg" } as const;

/**
 * Must be called straight from the click handler (no await before it).
 * A ref link gets `src=` for the path that carried it: x or fb for the web
 * intent, wa for the system sheet (WhatsApp is where most of it goes),
 * other for a copied caption.
 */
export async function shareTo(
  channel: RunShareChannel,
  text: string,
  url: string,
): Promise<ShareMethod> {
  if (channel === "copy") {
    return (await copy(`${text} ${withSrc(url, "copy")}`)) ? "copied" : "none";
  }
  if (channel !== "instagram" && channel !== "sheet") {
    const intentUrl = withSrc(url, SRC[channel]);
    // Open first: any await before window.open loses the user gesture.
    const href =
      channel === "whatsapp" || channel === "telegram"
        ? inviteDestUrl(channel === "whatsapp" ? "wa" : "tg", text, intentUrl)
        : shareIntentUrl(channel, text, intentUrl);
    if (openNow(href)) {
      void copy(`${text} ${intentUrl}`);
      return "intent";
    }
  }
  if (channel === "instagram" && !hasShareSheet()) {
    // No link opens a ready post: open Instagram, the text waits to be pasted.
    // The copy starts first: once Instagram is in front the clipboard refuses.
    const copying = copy(`${text} ${withSrc(url, "other")}`);
    const opened = openNow("https://www.instagram.com/");
    return (await copying) ? "copied" : opened ? "intent" : "none";
  }
  if (await systemSheet(text, withSrc(url, "wa"))) return "sheet";
  return (await copy(`${text} ${withSrc(url, "other")}`)) ? "copied" : "none";
}
