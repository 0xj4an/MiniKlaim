import { afterEach, describe, expect, it, vi } from "vitest";
import { mentionsUs, shareIntentUrl, shareSheetOrCopy } from "@/lib/client/share";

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
