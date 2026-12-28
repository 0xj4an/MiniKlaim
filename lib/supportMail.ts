import { type SupportContext, supportContextLines } from "@/lib/supportContext";

export const SUPPORT_EMAIL = "support@miniklaim.fun";

/** Short commit of the deployed build, baked in at build time. */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "dev";

/** What the player's problem is about. Picked in the support form. */
/**
 * Ordered by how often each comes up in the ticket history (2026-12-21).
 * The first ids are the old ones, so a form already open on an old build
 * still validates.
 */
export const SUPPORT_TOPICS = [
  "start",
  "claim",
  "wallet",
  "badges",
  "username",
  "challenge",
  "howto",
  "other",
] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

/** English labels for the subject line support reads, whatever the app locale. */
export const SUPPORT_TOPIC_LABELS: Record<SupportTopic, string> = {
  start: "Run, GPS or map",
  claim: "Claim or blocks",
  wallet: "Wallet link",
  badges: "Badge or NFT",
  username: "Username",
  challenge: "Challenge or prizes",
  howto: "How to play",
  other: "Something else",
};

/**
 * Shortest description the support form accepts. 37 of 63 support emails up to
 * 20 Oct 2026 arrived empty or with just a name, and the two that came through
 * the prefilled mailto still had only the template. A sentence is enough.
 */
export const SUPPORT_MIN_CHARS = 15;
export const SUPPORT_MAX_CHARS = 2000;

/** One optional screenshot, sent to support as an attachment. */
export const SUPPORT_SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;
export const SUPPORT_SCREENSHOT_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

function squash(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

export function isDescriptionValid(text: string): boolean {
  const length = squash(text).length;
  return length >= SUPPORT_MIN_CHARS && length <= SUPPORT_MAX_CHARS;
}

export function isEmailValid(email: string): boolean {
  const value = email.trim();
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

/** A form field that keeps the support form from sending. */
export type SupportMissing = "topic" | "description" | "email" | "screenshot";

/**
 * What the player still has to fix before the form can send, in the order
 * the fields appear on screen. Empty means it can send.
 */
export function supportFormMissing(form: {
  topic: SupportTopic | null;
  text: string;
  email: string;
  screenshotTooBig: boolean;
}): SupportMissing[] {
  const missing: SupportMissing[] = [];
  if (form.topic === null) missing.push("topic");
  if (!isDescriptionValid(form.text)) missing.push("description");
  if (!isEmailValid(form.email)) missing.push("email");
  if (form.screenshotTooBig) missing.push("screenshot");
  return missing;
}

export function isSupportTopic(value: unknown): value is SupportTopic {
  return typeof value === "string" && (SUPPORT_TOPICS as readonly string[]).includes(value);
}

export type SupportRequest = {
  topic: SupportTopic;
  description: string;
  email: string;
  wallet: string | null;
  locale: string | null;
  appVersion: string | null;
  /** The answer to the topic's one question (map loaded, which wallet, which badge). */
  detail?: string | null;
};

export type SupportError = "topic" | "description" | "email" | "wallet";

/** Validates the fields the form posts. Pure, so the route and tests share it. */
export function parseSupportRequest(fields: {
  topic?: unknown;
  description?: unknown;
  email?: unknown;
  wallet?: unknown;
  locale?: unknown;
  appVersion?: unknown;
  detail?: unknown;
}): { ok: true; data: SupportRequest } | { ok: false; error: SupportError } {
  if (!isSupportTopic(fields.topic)) return { ok: false, error: "topic" };
  const description = typeof fields.description === "string" ? fields.description.trim() : "";
  if (!isDescriptionValid(description)) return { ok: false, error: "description" };
  const email = typeof fields.email === "string" ? fields.email.trim() : "";
  if (!isEmailValid(email)) return { ok: false, error: "email" };
  const rawWallet = typeof fields.wallet === "string" ? fields.wallet.trim() : "";
  if (rawWallet && !/^0x[a-fA-F0-9]{40}$/.test(rawWallet)) return { ok: false, error: "wallet" };
  const short = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, 40) : null;
  return {
    ok: true,
    data: {
      topic: fields.topic,
      description,
      email,
      wallet: rawWallet || null,
      locale: short(fields.locale),
      appVersion: short(fields.appVersion),
      detail:
        typeof fields.detail === "string" && fields.detail.trim()
          ? fields.detail.trim().replace(/\s+/g, " ").slice(0, 200)
          : null,
    },
  };
}

/** A short id that gives every ticket a subject of its own. */
export function newTicketId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * Subject and plain-text body of the message support receives.
 *
 * Every ticket carries its own id in the subject. With the subject fixed per
 * topic, Gmail threads by subject and participants, and the form always sends
 * from the same address to the same address, so every ticket of a topic from
 * anywhere landed in one thread: on 16 Nov 2026 two threads held two
 * unrelated players each, and answering the thread answered only one of them.
 */
export function buildSupportEmail(
  req: SupportRequest,
  meta: {
    userAgent?: string | null;
    screenshot?: boolean;
    ticketId?: string;
    context?: SupportContext | null;
  },
): { subject: string; text: string } {
  const ticket = meta.ticketId ?? newTicketId();
  return {
    subject: `MiniKlaim support · ${SUPPORT_TOPIC_LABELS[req.topic]} · #${ticket}`,
    text: [
      req.description,
      "",
      "---",
      `Ticket: #${ticket}`,
      `Topic: ${SUPPORT_TOPIC_LABELS[req.topic]}`,
      ...(req.detail ? [`Detail: ${req.detail}`] : []),
      `Reply to: ${req.email}`,
      `Wallet: ${req.wallet ?? "not connected"}`,
      `Device: ${meta.userAgent || "unknown"}`,
      `App: ${req.appVersion ?? "unknown"}`,
      `Lang: ${req.locale ?? "unknown"}`,
      `Screenshot: ${meta.screenshot ? "attached" : "none"}`,
      ...(meta.context ? supportContextLines(meta.context) : []),
      "Sent from the in-app support form.",
    ].join("\n"),
  };
}

/** Where the auto-reply points players for answers they can find alone. */
export const SUPPORT_FAQ_URL = "https://miniklaim.fun/about";

/**
 * The mail the player gets right after sending the form: their ticket id, so
 * they can quote it, and the FAQ. In the language the app was in.
 */
export function buildSupportAutoReply(
  ticket: string,
  locale: string | null,
): { subject: string; text: string } {
  if (locale?.toLowerCase().startsWith("es")) {
    return {
      subject: `Recibimos tu mensaje \u00b7 #${ticket}`,
      text: [
        "Hola,",
        "",
        `Gracias por escribir a soporte de MiniKlaim. Tu ticket es #${ticket}. Leemos cada mensaje y te respondemos a este correo, normalmente en 24 horas.`,
        "",
        `Muchas preguntas ya tienen respuesta en las preguntas frecuentes: ${SUPPORT_FAQ_URL}`,
        "",
        `Si quieres agregar algo, responde a este correo y deja #${ticket} en el asunto.`,
        "",
        "MiniKlaim",
      ].join("\n"),
    };
  }
  return {
    subject: `We got your message \u00b7 #${ticket}`,
    text: [
      "Hi,",
      "",
      `Thanks for writing to MiniKlaim support. Your ticket is #${ticket}. We read every message and reply to this address, usually within 24 hours.`,
      "",
      `Many questions are already answered in the FAQ: ${SUPPORT_FAQ_URL}`,
      "",
      `To add anything, reply to this email and keep #${ticket} in the subject.`,
      "",
      "MiniKlaim",
    ].join("\n"),
  };
}

/**
 * mailto: link with the subject and a body that already carries what support
 * needs to help. Only a fallback now: the form posts to /api/support, and this
 * opens when that request fails.
 */
export function supportMailto(opts: {
  subject: string;
  prompt: string;
  description?: string;
  topicLabel?: string;
  wallet?: string | null;
  userAgent?: string;
  locale?: string;
  context?: SupportContext | null;
}): string {
  const subject = opts.topicLabel ? `${opts.subject} · ${opts.topicLabel}` : opts.subject;
  const lines = [
    opts.prompt,
    ...(opts.description?.trim() ? [opts.description.trim()] : ["", ""]),
    "",
    "---",
    `Wallet: ${opts.wallet ?? "not connected"}`,
    `Device: ${opts.userAgent ?? "unknown"}`,
    `App: ${APP_VERSION}`,
    ...(opts.locale ? [`Lang: ${opts.locale}`] : []),
    ...(opts.context ? supportContextLines(opts.context) : []),
  ];
  const params = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
  return `mailto:${SUPPORT_EMAIL}?${params}`;
}

/**
 * What the support_failed event says about a send that threw before any
 * answer (status 0): the error's name and a short message, so a failure on
 * the phone can be told apart (offline, aborted, body too big, CSP...). The
 * message is cut and stripped of anything that looks like an address, a
 * host, an IP or a URL, since it goes to analytics. The name is kept only
 * when it is a plain word such as TypeError; anything else becomes "Error".
 */
export function sendErrorInfo(err: unknown): { error_name: string; error_message: string } {
  const name =
    err instanceof Error
      ? err.name || "Error"
      : typeof err === "object" && err !== null && "name" in err && typeof err.name === "string"
        ? err.name
        : typeof err;
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : typeof err === "object" && err !== null && "message" in err && typeof err.message === "string"
          ? err.message
          : "";
  const message = raw
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/0x[0-9a-fA-F]{6,}/g, "<hex>")
    // A wallet address or hash written without 0x.
    .replace(/\b[0-9a-fA-F]{40,}\b/g, "<hex>")
    .replace(/[^\s@]+@[^\s@]+/g, "<email>")
    // Stellar account (G...) and muxed (M...) addresses: base32, 56 or 69.
    .replace(/\b[GM][A-Z2-7]{55}(?:[A-Z2-7]{13})?\b/g, "<address>")
    // An IPv6 address, bracketed or not, with an optional port. Only runs
    // with "::" or all 8 groups count, so a time like 12:30:45 stays.
    .replace(
      /\[?(?:[0-9a-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{1,4})?(?:%\w+)?\]?(?::\d+)?/gi,
      (m) => (m.includes("::") || (m.match(/:/g) ?? []).length >= 7 ? "<ip>" : m),
    )
    // An IPv4 address, with or without a port.
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "<ip>")
    // A host with no scheme (www.x.com, miniklaim.fun/api/support): a dot,
    // then a letters-only top-level label, with any path after it.
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/\S*)?/gi, "<host>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  const safeName = /^[A-Za-z]{1,40}$/.test(name) ? name : "Error";
  return { error_name: safeName, error_message: message };
}
