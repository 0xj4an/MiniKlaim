import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canSharePicture,
  inviteDestUrl,
  mentionsUs,
  sendInvite,
  shareIntentUrl,
  sharePicture,
  shareSheetOrCopy,
  shareTo,
  startInvite,
  whatsappUrl,
} from "@/lib/client/share";

describe("shareIntentUrl", () => {
  it("builds the X intent with text and url", () => {
    expect(
      shareIntentUrl(
        "x",
        "I captured 5 blocks on @MiniKlaim.",
        "https://miniklaim.fun/p/a",
      ),
    ).toBe(
      "https://x.com/intent/post?text=I%20captured%205%20blocks%20on%20%40MiniKlaim.&url=https%3A%2F%2Fminiklaim.fun%2Fp%2Fa",
    );
  });
  it("adds via @MiniKlaim to a caption that does not mention the game", () => {
    expect(
      shareIntentUrl("x", "I captured 5 blocks", "https://miniklaim.fun/p/a"),
    ).toBe(
      "https://x.com/intent/post?text=I%20captured%205%20blocks&url=https%3A%2F%2Fminiklaim.fun%2Fp%2Fa&via=MiniKlaim",
    );
  });
  it("finds the mention whatever its case, and not inside another handle", () => {
    expect(mentionsUs("on @miniklaim.")).toBe(true);
    expect(mentionsUs("on @MiniKlaim")).toBe(true);
    expect(mentionsUs("on MiniKlaim")).toBe(false);
    expect(mentionsUs("on @MiniKlaimFans")).toBe(false);
  });
  it("builds the Facebook sharer", () => {
    expect(shareIntentUrl("facebook", "hi", "https://miniklaim.fun")).toContain(
      "facebook.com/sharer/sharer.php?u=https%3A%2F%2Fminiklaim.fun",
    );
  });
});

// B016-share: the crew invite goes to the share sheet first, the clipboard
// only without one, and says "none" when both fail so the card can show the
// link instead of doing nothing.
describe("shareSheetOrCopy", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://miniklaim.fun/crew?ref=ana";

  it("uses the share sheet when there is one, with src=wa", async () => {
    const share = vi.fn(async (_data: ShareData) => undefined);
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareSheetOrCopy("Join", url)).toBe("sheet");
    expect(share.mock.calls[0][0].url).toContain("src=wa");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("counts a closed sheet as handled", async () => {
    const share = vi.fn(async () => {
      throw new DOMException("closed", "AbortError");
    });
    vi.stubGlobal("navigator", { share, clipboard: { writeText: vi.fn() } });
    expect(await shareSheetOrCopy("Join", url)).toBe("sheet");
  });

  it("copies when there is no share sheet", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareSheetOrCopy("Join", url)).toBe("copied");
    expect(writeText.mock.calls[0][0]).toContain("src=other");
  });

  it("answers none when the sheet fails and the clipboard is blocked", async () => {
    const share = vi.fn(async () => {
      throw new DOMException("no", "NotAllowedError");
    });
    const writeText = vi.fn(async () => {
      throw new Error("blocked");
    });
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await shareSheetOrCopy("Join", url)).toBe("none");
  });
});

// B016-share-3: chosen by capability. Where navigator.share exists the system
// sheet opens; where it does not (Android MiniPay) our own sheet does.
describe("startInvite", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://miniklaim.fun/c/ana?ref=ana";

  it("uses the system sheet when there is one, with src=other", async () => {
    const open = vi.fn();
    const share = vi.fn(async (_data: ShareData) => undefined);
    vi.stubGlobal("window", { open });
    vi.stubGlobal("navigator", { share });
    expect(await startInvite("Join", url)).toBe("sheet");
    expect(open).not.toHaveBeenCalled();
    expect(share.mock.calls[0][0].url).toBe("https://miniklaim.fun/c/ana?ref=ana&src=other");
  });

  it("counts a closed sheet as handled", async () => {
    const share = vi.fn(async () => {
      throw new DOMException("closed", "AbortError");
    });
    vi.stubGlobal("navigator", { share });
    expect(await startInvite("Join", url)).toBe("sheet");
  });

  it("asks for our own sheet when there is no navigator.share", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn() } });
    expect(await startInvite("Join", url)).toBe("picker");
  });

  it("asks for our own sheet when the system sheet fails", async () => {
    const share = vi.fn(async () => {
      throw new DOMException("no", "NotAllowedError");
    });
    vi.stubGlobal("navigator", { share });
    expect(await startInvite("Join", url)).toBe("picker");
  });
});

describe("sendInvite", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://miniklaim.fun/c/ana?ref=ana";
  const opened = () => {
    const open = vi.fn((_href: string, _target?: string) => ({ opener: {} }));
    vi.stubGlobal("window", { open });
    return open;
  };

  it("opens wa.me with the whole message and src=wa", async () => {
    const open = opened();
    expect(await sendInvite("wa", "Join my crew", url)).toBe("opened");
    const href = String(open.mock.calls[0][0]);
    expect(href.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(href.slice("https://wa.me/?text=".length))).toBe(
      "Join my crew https://miniklaim.fun/c/ana?ref=ana&src=wa",
    );
  });

  it("gives every destination its own src", async () => {
    const open = opened();
    for (const dest of ["tg", "x", "fb"] as const) {
      await sendInvite(dest, "Join", url);
    }
    const hrefs = open.mock.calls.map((c) => decodeURIComponent(String(c[0])));
    expect(hrefs[0]).toContain("https://t.me/share/url?url=");
    expect(hrefs[0]).toContain("ref=ana&src=tg");
    expect(hrefs[1]).toContain("https://x.com/intent/post?");
    expect(hrefs[1]).toContain("ref=ana&src=x");
    expect(hrefs[2]).toContain("https://www.facebook.com/sharer/sharer.php?u=");
    expect(hrefs[2]).toContain("ref=ana&src=fb");
  });

  it("copies the message with src=copy", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await sendInvite("copy", "Join", url)).toBe("copied");
    expect(writeText.mock.calls[0][0]).toBe("Join https://miniklaim.fun/c/ana?ref=ana&src=copy");
  });

  it("says none when the popup or the clipboard is blocked", async () => {
    vi.stubGlobal("window", { open: vi.fn(() => null) });
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: vi.fn(async () => {
          throw new Error("denied");
        }),
      },
    });
    expect(await sendInvite("wa", "Join", url)).toBe("none");
    expect(await sendInvite("copy", "Join", url)).toBe("none");
  });

  it("builds the WhatsApp and Telegram links with the text encoded", () => {
    expect(whatsappUrl("a & b", "https://x.y/?ref=a&src=wa")).toBe(
      "https://wa.me/?text=a%20%26%20b%20https%3A%2F%2Fx.y%2F%3Fref%3Da%26src%3Dwa",
    );
    expect(inviteDestUrl("tg", "a & b", "https://x.y/?ref=a&src=tg")).toBe(
      "https://t.me/share/url?url=https%3A%2F%2Fx.y%2F%3Fref%3Da%26src%3Dtg&text=a%20%26%20b",
    );
  });
});

// The run's share sheet (27 Dec 2026): one button per app that a web page can
// open, and the system menu, with the run's picture, for the rest.
describe("shareTo", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://miniklaim.fun/r/1?ref=ana";
  const clipboard = () => ({ writeText: vi.fn(async (_text: string) => undefined) });

  it("opens each app inside the tap, with its own src", async () => {
    const open = vi.fn((_href: string, _target?: string) => ({ opener: {} }));
    vi.stubGlobal("window", { open });
    vi.stubGlobal("navigator", { clipboard: clipboard() });
    for (const channel of ["whatsapp", "telegram", "x", "facebook"] as const) {
      const sent = shareTo(channel, "I ran", url);
      expect(open).toHaveBeenCalledTimes(1);
      expect(await sent).toBe("intent");
      const href = decodeURIComponent(String(open.mock.calls[0][0]));
      const [host, src] = {
        whatsapp: ["https://wa.me/", "wa"],
        telegram: ["https://t.me/share/url", "tg"],
        x: ["https://x.com/intent/post", "x"],
        facebook: ["https://www.facebook.com/sharer/", "fb"],
      }[channel];
      expect(href.startsWith(host)).toBe(true);
      expect(href).toContain(`ref=ana&src=${src}`);
      open.mockClear();
    }
  });

  it("copies the text and opens Instagram where there is no system menu", async () => {
    const order: string[] = [];
    const open = vi.fn((_href: string) => {
      order.push("open");
      return { opener: {} };
    });
    const writeText = vi.fn(async (_text: string) => {
      order.push("copy");
    });
    vi.stubGlobal("window", { open });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareTo("instagram", "I ran", url)).toBe("copied");
    expect(open.mock.calls[0][0]).toBe("https://www.instagram.com/");
    expect(order).toEqual(["copy", "open"]);
  });

  it("does not claim a copy when the clipboard refuses", async () => {
    vi.stubGlobal("window", { open: vi.fn(() => ({ opener: {} })) });
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) },
    });
    expect(await shareTo("instagram", "I ran", url)).toBe("intent");
  });

  it("copies the link without opening anything", async () => {
    const open = vi.fn();
    const clip = clipboard();
    vi.stubGlobal("window", { open });
    vi.stubGlobal("navigator", { clipboard: clip });
    expect(await shareTo("copy", "I ran", url)).toBe("copied");
    expect(clip.writeText.mock.calls[0][0]).toContain("src=copy");
    expect(open).not.toHaveBeenCalled();
  });
});

describe("sharePicture", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://miniklaim.fun/r/1?ref=ana";
  const file = new File(["png"], "miniklaim-run.png", { type: "image/png" });

  it("gives the menu the picture alone and leaves the text to paste", async () => {
    const order: string[] = [];
    const share = vi.fn(async (_data: ShareData) => void order.push("share"));
    const writeText = vi.fn(async (_text: string) => void order.push("copy"));
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    expect(await sharePicture(file, "I ran", url)).toEqual({ method: "sheet", paste: true });
    expect(order).toEqual(["share", "copy"]);
    expect(share.mock.calls[0][0]).toEqual({ files: [file] });
    expect(writeText.mock.calls[0][0]).toContain("I ran https://miniklaim.fun/r/1");
  });

  it("counts a closed menu as handled", async () => {
    const share = vi.fn(async () => Promise.reject(new DOMException("closed", "AbortError")));
    vi.stubGlobal("navigator", { share, clipboard: { writeText: vi.fn(async () => undefined) } });
    expect(await sharePicture(file, "I ran", url)).toEqual({ method: "sheet", paste: false });
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("falls back to the text and link when the menu refuses the picture", async () => {
    const share = vi.fn(async (data: ShareData) => {
      if (data.files) throw new DOMException("no", "NotAllowedError");
    });
    vi.stubGlobal("navigator", { share, clipboard: { writeText: vi.fn(async () => undefined) } });
    expect(await sharePicture(file, "I ran", url)).toEqual({ method: "sheet", paste: false });
    expect(share.mock.calls[1][0].url).toContain("/r/1");
  });

  it("knows when the browser cannot take a picture", () => {
    vi.stubGlobal("navigator", {});
    expect(canSharePicture(file)).toBe(false);
    vi.stubGlobal("navigator", { canShare: (d: ShareData) => !!d.files?.length });
    expect(canSharePicture(file)).toBe(true);
  });
});
