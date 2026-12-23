import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SettleHold } from "@/app/SettleHold";

const html = (hold: boolean) =>
  renderToStaticMarkup(
    <SettleHold hold={hold} ready={false} placeholder={<p>frame</p>}>
      <p>cards</p>
    </SettleHold>,
  );

describe("SettleHold", () => {
  it("shows the placeholder and lays the cards out unseen at the top while it holds", () => {
    const out = html(true);
    expect(out).toContain("<p>frame</p>");
    expect(out).toMatch(/class="invisible absolute inset-x-0 top-0[^"]*"[^>]*><p>cards<\/p>/);
    expect(out).toContain('aria-hidden="true"');
  });

  it("shows the cards as they come when it does not hold", () => {
    const out = html(false);
    expect(out).not.toContain("frame");
    expect(out).toBe('<div class="contents"><div class="contents"><p>cards</p></div></div>');
  });
});
