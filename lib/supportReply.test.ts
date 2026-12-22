import { describe, expect, it } from "vitest";
import { SUPPORT_MARK_URL, supportReplyHtml, supportReplyText } from "@/lib/supportReply";

describe("supportReplyHtml", () => {
  it("frames the reply with the mark, the card and the ticket line", () => {
    const html = supportReplyHtml({ name: "Ada", body: "Your blocks are back.\n\nThanks for the report.", ticketId: "B822B82C" });
    expect(html).toContain(SUPPORT_MARK_URL);
    expect(html).toContain("Hi Ada,");
    expect(html).toContain('<p style="margin:0 0 12px">Your blocks are back.</p><p style="margin:0 0 12px">Thanks for the report.</p>');
    expect(html).toContain("Ticket #B822B82C. Reply to this email to answer.");
    expect(html).toContain('name="color-scheme" content="light dark"');
  });

  it("escapes what the player and support wrote", () => {
    const html = supportReplyHtml({ name: "<b>x</b>", body: "a < b & c", ticketId: "#1" });
    expect(html).toContain("Hi &lt;b&gt;x&lt;/b&gt;,");
    expect(html).toContain("a &lt; b &amp; c");
    expect(html).toContain("Ticket #1.");
  });

  it("speaks Spanish when asked", () => {
    const html = supportReplyHtml({ name: "Ana", body: "Listo.", ticketId: "9", locale: "es" });
    expect(html).toContain("Hola Ana,");
    expect(html).toContain("Soporte de MiniKlaim");
    expect(html).toContain("Responde a este correo para contestar.");
  });
});

describe("supportReplyText", () => {
  it("keeps the plain body", () => {
    expect(supportReplyText({ name: "Ada", body: "Done.", ticketId: "#7" })).toBe(
      "Hi Ada,\n\nDone.\n\nMiniKlaim Support\n\nTicket #7. Reply to this email to answer. miniklaim.fun\n",
    );
  });
});
