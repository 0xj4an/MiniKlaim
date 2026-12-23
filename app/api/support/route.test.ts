import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupportRateLimit } from "@/lib/supportRateLimit";
import { resetAutoReplyLimit } from "@/lib/supportAutoReplyLimit";
import { POST } from "./route";

function form(
  fields: Record<string, string | File>,
  ip = "203.0.113.7",
): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new Request("https://www.miniklaim.fun/api/support", {
    method: "POST",
    body,
    headers: {
      "x-forwarded-for": ip,
      "user-agent": "Mozilla/5.0 (Linux; Android 15)",
    },
  });
}

const valid = {
  topic: "start",
  description: "I tapped Start and the map stayed white",
  email: "player@example.com",
  wallet: "0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856",
  locale: "en",
  appVersion: "abc1234",
};

describe("POST /api/support", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    resetSupportRateLimit();
    resetAutoReplyLimit();
    process.env.RESEND_API_KEY = "re_test";
    fetchMock
      .mockReset()
      .mockResolvedValue(
        new Response(JSON.stringify({ id: "x" }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.RESEND_API_KEY;
  });

  it("sends the ticket to support with reply-to set to the player", async () => {
    const res = await POST(form(valid));
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const payload = JSON.parse(init.body);
    expect(payload.to).toEqual(["support@miniklaim.fun"]);
    expect(payload.reply_to).toBe("player@example.com");
    expect(payload.subject).toMatch(/^MiniKlaim support · Run, GPS or map · #[0-9A-F]{8}$/);
    const { ticket } = await res.json();
    expect(payload.subject.endsWith(`#${ticket}`)).toBe(true);
    expect(payload.text).toContain(
      "Wallet: 0x8f51DC0791CdDDDCE08052FfF939eb7cf0c17856",
    );
  });

  it("sends the player an auto-reply with the ticket id, in their language", async () => {
    const res = await POST(form({ ...valid, locale: "es", detail: "Map loaded: no" }));
    expect(res.status).toBe(200);
    const { ticket, autoReply } = await res.json();
    expect(autoReply).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const ticketMail = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(ticketMail.text).toContain("Detail: Map loaded: no");
    const reply = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(reply.to).toEqual(["player@example.com"]);
    expect(reply.from).toBe("MiniKlaim Support <support@miniklaim.fun>");
    expect(reply.reply_to).toBe("support@miniklaim.fun");
    expect(reply.subject).toBe(`Recibimos tu mensaje · #${ticket}`);
    expect(reply.text).toContain(`#${ticket}`);
    expect(reply.text).toContain("https://miniklaim.fun/about");
  });

  it("keeps the player's own text out of the auto-reply", async () => {
    await POST(form({ ...valid, description: "Buy cheap pills at spam.example" }));
    const reply = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(reply.text).not.toContain("spam.example");
    expect(reply.subject).not.toContain("spam.example");
  });

  it("accepts every ticket but auto-replies to one address only 3 times an hour", async () => {
    const autoReplies = () =>
      fetchMock.mock.calls.filter(
        ([, init]) => JSON.parse(init.body).from.startsWith("MiniKlaim Support"),
      ).length;
    for (let i = 0; i < 6; i++) {
      const res = await POST(
        form(
          { ...valid, email: i % 2 ? "Victim+x@example.com" : "victim@example.com", wallet: `0x${String(i).padStart(40, "0")}` },
          `198.51.100.${i}`,
        ),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      // One recipient (case and +tag folded): 3 copies an hour, then the limit skips it.
      expect(body.autoReply).toBe(i < 3);
    }
    // 6 tickets to support, 3 auto-replies.
    expect(fetchMock).toHaveBeenCalledTimes(9);
    expect(autoReplies()).toBe(3);
  });

  it("still answers ok when the auto-reply fails", async () => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "x" }), { status: 200 }))
      .mockRejectedValueOnce(new Error("network down"));
    const res = await POST(form(valid));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.ticket).toMatch(/^[0-9A-F]{8}$/);
    expect(body.autoReply).toBe(false);
  });

  it("still answers ok when Resend refuses the auto-reply", async () => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "x" }), { status: 200 }))
      .mockResolvedValueOnce(new Response("nope", { status: 422 }));
    const res = await POST(form(valid));
    expect(res.status).toBe(200);
    expect((await res.json()).autoReply).toBe(false);
  });

  it("rejects an empty description without sending anything", async () => {
    const res = await POST(form({ ...valid, description: "Hi" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "description" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops bot submissions silently", async () => {
    const res = await POST(form({ ...valid, website: "http://spam.example" }));
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("attaches a screenshot", async () => {
    const shot = new File([new Uint8Array([137, 80, 78, 71])], "s.png", {
      type: "image/png",
    });
    const res = await POST(form({ ...valid, screenshot: shot }));
    expect(res.status).toBe(200);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.attachments).toEqual([
      { filename: "screenshot.png", content: "iVBORw==" },
    ]);
  });

  it("adds the app context, and still sends when it is broken", async () => {
    const context = JSON.stringify({
      screens: ["/run"],
      apiErrors: [{ route: "/api/hexes", status: 504, secondsAgo: 5 }],
    });
    expect((await POST(form({ ...valid, context }))).status).toBe(200);
    expect((await POST(form({ ...valid, context: "{" }))).status).toBe(200);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).text);
    expect(first).toContain("504 /api/hexes (5 s ago)");
    expect(second).not.toContain("API errors");
  });

  it("rate limits after three messages", async () => {
    for (let i = 0; i < 3; i++)
      expect((await POST(form(valid))).status).toBe(200);
    expect((await POST(form(valid))).status).toBe(429);
  });

  it("answers 503 when Resend is not configured", async () => {
    delete process.env.RESEND_API_KEY;
    expect((await POST(form(valid))).status).toBe(503);
  });

  it("answers 502 when Resend rejects the mail", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 422 }));
    expect((await POST(form(valid))).status).toBe(502);
  });
});
