import { describe, expect, it } from "vitest";
import { sendErrorInfo, supportFormMissing, supportMailto } from "@/lib/supportMail";

describe("supportMailto", () => {
  it("fills subject and a body with wallet, device and version", () => {
    const href = supportMailto({
      subject: "MiniKlaim support",
      prompt: "Tell us what happened:",
      wallet: "0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856",
      userAgent: "Mozilla/5.0 (Linux; Android 14)",
      locale: "es",
    });
    expect(
      href.startsWith(
        "mailto:support@miniklaim.fun?subject=MiniKlaim%20support&body=",
      ),
    ).toBe(true);
    const body = decodeURIComponent(href.split("&body=")[1]);
    expect(body).toContain(
      "Wallet: 0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856",
    );
    expect(body).toContain("Device: Mozilla/5.0 (Linux; Android 14)");
    expect(body).toContain("App: ");
    expect(body).toContain("Lang: es");
  });

  it("says when no wallet is connected", () => {
    const body = decodeURIComponent(
      supportMailto({ subject: "s", prompt: "p" }).split("&body=")[1],
    );
    expect(body).toContain("Wallet: not connected");
  });
});

describe("support form rules", () => {
  it("needs a real sentence, not the template or a name", async () => {
    const { isDescriptionValid } = await import("@/lib/supportMail");
    expect(isDescriptionValid("")).toBe(false);
    expect(isDescriptionValid("Garzali aliyu")).toBe(false);
    expect(isDescriptionValid("   Hi    ")).toBe(false);
    expect(isDescriptionValid("The map stays white and Start does nothing")).toBe(true);
  });

  it("puts the description and the topic in the mail", () => {
    const href = supportMailto({
      subject: "MiniKlaim support",
      prompt: "Tell us what happened:",
      description: "Claim button spins forever",
      topicLabel: "Claiming blocks",
    });
    expect(href).toContain("subject=MiniKlaim%20support%20%C2%B7%20Claiming%20blocks");
    const body = decodeURIComponent(href.split("&body=")[1]);
    expect(body.startsWith("Tell us what happened:\nClaim button spins forever\n")).toBe(true);
  });
});

describe("parseSupportRequest", () => {
  const base = {
    topic: "claim",
    description: "The claim button spins forever after my run",
    email: "player@example.com",
    wallet: "0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856",
    locale: "en",
    appVersion: "474b888",
  };

  it("accepts a complete request", async () => {
    const { parseSupportRequest } = await import("@/lib/supportMail");
    const parsed = parseSupportRequest(base);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.topic).toBe("claim");
      expect(parsed.data.wallet).toBe(base.wallet);
    }
  });

  it("rejects what used to reach the inbox", async () => {
    const { parseSupportRequest } = await import("@/lib/supportMail");
    expect(parseSupportRequest({ ...base, topic: "money" })).toEqual({ ok: false, error: "topic" });
    expect(parseSupportRequest({ ...base, description: "Garzali aliyu" })).toEqual({
      ok: false,
      error: "description",
    });
    expect(parseSupportRequest({ ...base, description: "0726919614" })).toEqual({
      ok: false,
      error: "description",
    });
    expect(parseSupportRequest({ ...base, email: "Amospapa688" })).toEqual({ ok: false, error: "email" });
    expect(parseSupportRequest({ ...base, wallet: "0x123" })).toEqual({ ok: false, error: "wallet" });
  });

  it("allows a player without a connected wallet", async () => {
    const { parseSupportRequest } = await import("@/lib/supportMail");
    const parsed = parseSupportRequest({ ...base, wallet: "" });
    expect(parsed.ok && parsed.data.wallet).toBe(null);
  });
});

describe("buildSupportEmail", () => {
  it("puts the topic in the subject and the context under the description", async () => {
    const { buildSupportEmail } = await import("@/lib/supportMail");
    const mail = buildSupportEmail(
      {
        topic: "start",
        description: "I tapped Start and the map stayed white",
        email: "player@example.com",
        wallet: null,
        locale: "es",
        appVersion: "abc1234",
      },
      { userAgent: "Mozilla/5.0 (Linux; Android 15)", screenshot: true, ticketId: "A1B2C3D4" },
    );
    expect(mail.subject).toBe("MiniKlaim support · Run, GPS or map · #A1B2C3D4");
    expect(mail.text).toContain("Ticket: #A1B2C3D4");
    expect(mail.text.startsWith("I tapped Start and the map stayed white\n")).toBe(true);
    expect(mail.text).toContain("Reply to: player@example.com");
    expect(mail.text).toContain("Wallet: not connected");
    expect(mail.text).toContain("App: abc1234");
    expect(mail.text).toContain("Screenshot: attached");
  });
});

describe("buildSupportEmail ticket ids", () => {
  it("gives two tickets of the same topic different subjects", async () => {
    const { buildSupportEmail } = await import("@/lib/supportMail");
    const req = {
      topic: "wallet" as const,
      description: "I can't remember my wallet",
      email: "player@example.com",
      wallet: null,
      locale: null,
      appVersion: null,
    };
    const a = buildSupportEmail(req, {});
    const b = buildSupportEmail(req, {});
    expect(a.subject).toMatch(/^MiniKlaim support · Wallet link · #[0-9A-F]{8}$/);
    expect(a.subject).not.toBe(b.subject);
  });
});

describe("allowSupportRequest", () => {
  it("lets three messages through per hour and key", async () => {
    const { allowSupportRequest, resetSupportRateLimit } = await import("@/lib/supportRateLimit");
    resetSupportRateLimit();
    const now = 1_000_000;
    expect(allowSupportRequest("ip|wallet", now)).toBe(true);
    expect(allowSupportRequest("ip|wallet", now + 1)).toBe(true);
    expect(allowSupportRequest("ip|wallet", now + 2)).toBe(true);
    expect(allowSupportRequest("ip|wallet", now + 3)).toBe(false);
    expect(allowSupportRequest("other", now + 3)).toBe(true);
    expect(allowSupportRequest("ip|wallet", now + 60 * 60 * 1000 + 1)).toBe(true);
  });
});

describe("support topic detail and auto-reply", () => {
  it("keeps the topic's one answer, squashed and capped", async () => {
    const { parseSupportRequest } = await import("./supportMail");
    const parsed = parseSupportRequest({
      topic: "start",
      description: "The map stayed white after Start",
      email: "player@example.com",
      detail: "  Map   loaded:\n no  ",
    });
    expect(parsed.ok && parsed.data.detail).toBe("Map loaded: no");
    const long = parseSupportRequest({
      topic: "howto",
      description: "How do I capture a block here?",
      email: "player@example.com",
      detail: "x".repeat(500),
    });
    expect(long.ok && long.data.detail?.length).toBe(200);
  });

  it("writes the auto-reply in Spanish or English with the ticket and the FAQ", async () => {
    const { buildSupportAutoReply, SUPPORT_FAQ_URL } = await import("./supportMail");
    const es = buildSupportAutoReply("A1B2C3D4", "es-CO");
    expect(es.subject).toBe("Recibimos tu mensaje · #A1B2C3D4");
    expect(es.text).toContain(SUPPORT_FAQ_URL);
    const en = buildSupportAutoReply("A1B2C3D4", null);
    expect(en.subject).toBe("We got your message · #A1B2C3D4");
    expect(en.text).toContain("#A1B2C3D4");
  });
});

describe("sendErrorInfo", () => {
  it("names a fetch TypeError and keeps its message", () => {
    expect(sendErrorInfo(new TypeError("Failed to fetch"))).toEqual({
      error_name: "TypeError",
      error_message: "Failed to fetch",
    });
  });

  it("reads a DOMException-like abort", () => {
    expect(
      sendErrorInfo({ name: "AbortError", message: "The user aborted a request." }),
    ).toEqual({ error_name: "AbortError", error_message: "The user aborted a request." });
  });

  it("strips urls, addresses and emails and cuts long messages", () => {
    const out = sendErrorInfo(
      new Error(
        `Load failed https://miniklaim.fun/api/support 0xaeb58c1d939ad09407e2f7937eb8b4f6757b24a0 a@b.co ${"x".repeat(300)}`,
      ),
    );
    expect(out.error_message.startsWith("Load failed <url> <hex> <email> ")).toBe(true);
    expect(out.error_message.length).toBe(160);
  });

  it("handles a thrown string or nothing", () => {
    expect(sendErrorInfo("boom")).toEqual({ error_name: "string", error_message: "boom" });
    expect(sendErrorInfo(undefined)).toEqual({ error_name: "undefined", error_message: "" });
  });

  it("strips hosts without a scheme and Stellar addresses", () => {
    const g = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
    expect(
      sendErrorInfo(
        new Error(`NetworkError at www.x.com and miniklaim.fun/api/support for ${g}`),
      ).error_message,
    ).toBe("NetworkError at <host> and <host> for <address>");
  });

  it("keeps ordinary words and error names", () => {
    expect(
      sendErrorInfo(new TypeError("NetworkError when attempting to fetch resource.")).error_message,
    ).toBe("NetworkError when attempting to fetch resource.");
    expect(sendErrorInfo(new Error("Load failed")).error_message).toBe("Load failed");
  });

  it("strips bare IPs with a port and hex written without 0x", () => {
    const hex = "aeb58c1d939ad09407e2f7937eb8b4f6757b24a0";
    expect(
      sendErrorInfo(new Error(`connect ECONNREFUSED 10.0.0.12:443 from ${hex} or 1.2.3.4`)).error_message,
    ).toBe("connect ECONNREFUSED <ip> from <hex> or <ip>");
  });

  it("keeps the error name only when it is a plain word", () => {
    expect(sendErrorInfo({ name: "AbortError", message: "" }).error_name).toBe("AbortError");
    expect(sendErrorInfo({ name: "a@b.co", message: "" }).error_name).toBe("Error");
    expect(sendErrorInfo({ name: "Error at 0xaeb58c1d", message: "" }).error_name).toBe("Error");
    expect(sendErrorInfo({ name: "X".repeat(41), message: "" }).error_name).toBe("Error");
  });

  it("strips IPv6 addresses but keeps clock times", () => {
    expect(
      sendErrorInfo(
        new Error("connect to [2001:db8::1]:443 or fe80::1%eth0 or 2001:0db8:85a3:0000:0000:8a2e:0370:7334 at 12:30:45"),
      ).error_message,
    ).toBe("connect to <ip> or <ip> or <ip> at 12:30:45");
    expect(sendErrorInfo(new Error("from ::ffff:10.0.0.1 down")).error_message).toBe("from <ip> down");
  });
});

describe("supportFormMissing", () => {
  const ok = { topic: "start" as const, text: "The map stayed white after Start", email: "a@b.co", screenshotTooBig: false };

  it("is empty when the form can send", () => {
    expect(supportFormMissing(ok)).toEqual([]);
  });

  it("lists every field to fix, in screen order", () => {
    expect(supportFormMissing({ topic: null, text: "short", email: "nope", screenshotTooBig: true })).toEqual([
      "topic",
      "description",
      "email",
      "screenshot",
    ]);
  });

  it("names the missing topic on its own", () => {
    expect(supportFormMissing({ ...ok, topic: null })).toEqual(["topic"]);
  });
});
