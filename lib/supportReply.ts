/**
 * The support reply email in the brand kit's frame (files/email/
 * support-reply.html): the MK mark and wordmark, the reply on a white card
 * with an ink edge, and the ticket line under it. The plain text stays as
 * support writes it; only the frame is added. It works in light and dark
 * mail apps: no background images, and a transparent mark.
 *
 * Support drafts a reply with supportReplyHtml for the HTML part and
 * supportReplyText for the plain part.
 */

export const SUPPORT_MARK_URL = "https://miniklaim.fun/brand/mark-email-96.png";

export type SupportReply = {
  /** The player's name or handle, as they signed the ticket. */
  name: string;
  /** The reply, plain text. Blank lines start a new paragraph. */
  body: string;
  /** Ticket id, without the "#". */
  ticketId: string;
  locale?: "en" | "es";
};

const COPY = {
  en: { hi: "Hi", team: "MiniKlaim Support", foot: (id: string) => `Ticket #${id}. Reply to this email to answer. miniklaim.fun` },
  es: { hi: "Hola", team: "Soporte de MiniKlaim", foot: (id: string) => `Ticket #${id}. Responde a este correo para contestar. miniklaim.fun` },
} as const;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Paragraphs from blank lines, line breaks kept inside them. */
function paragraphs(body: string): string {
  return body
    .trim()
    .split(/\n\s*\n/)
    .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function supportReplyHtml(reply: SupportReply): string {
  const c = COPY[reply.locale ?? "en"];
  const name = escapeHtml(reply.name.trim());
  const id = escapeHtml(reply.ticketId.replace(/^#/, ""));
  return `<!doctype html>
<html style="background:#f5f7f9" class="bg"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>@media (prefers-color-scheme: dark){.bg{background:#0f1424!important}.card{background:#1a2138!important;border-color:#3a4670!important}.tx{color:#eef1f7!important}.sub{color:#9aa4bd!important}}</style></head>
<body style="margin:0;padding:0;background:#f5f7f9;min-height:100%" class="bg">
<table role="presentation" width="100%" height="100%" cellpadding="0" cellspacing="0" class="bg" style="background:#f5f7f9;padding:24px 0;min-height:100%"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 16px 16px"><img src="${SUPPORT_MARK_URL}" width="40" height="40" alt="MiniKlaim" style="vertical-align:middle;border:0"> <span class="tx" style="font:800 22px/40px 'Barlow Condensed',Arial Narrow,Arial,sans-serif;color:#1b2140;vertical-align:middle">MiniKlaim</span></td></tr>
<tr><td style="padding:0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card" style="background:#ffffff;border:2px solid #1b2140;border-radius:16px">
<tr><td class="tx" style="padding:20px;font:400 16px/1.5 Barlow,Arial,sans-serif;color:#1b2140">
<p style="margin:0 0 12px">${c.hi} ${name},</p>
${paragraphs(reply.body)}
<p style="margin:0">${c.team}</p></td></tr></table></td></tr>
<tr><td class="sub" style="padding:16px;font:400 13px/1.4 Barlow,Arial,sans-serif;color:#566074">${escapeHtml(c.foot(id))}</td></tr>
</table></td></tr></table></body></html>`;
}

/** The same reply as plain text, for the text part of the email. */
export function supportReplyText(reply: SupportReply): string {
  const c = COPY[reply.locale ?? "en"];
  const id = reply.ticketId.replace(/^#/, "");
  return `${c.hi} ${reply.name.trim()},\n\n${reply.body.trim()}\n\n${c.team}\n\n${c.foot(id)}\n`;
}
