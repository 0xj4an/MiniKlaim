import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n", () => ({
  useLocale: () => ({ t: (key: string) => `[${key}]`, locale: "en" }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/client/share", () => ({ shareTo: vi.fn() }));

const { PrizeClaim } = await import("@/app/ChallengePrize");

type Props = Parameters<typeof PrizeClaim>[0];

function props(over: Partial<Props>): Props {
  return {
    challengeId: "test-week",
    status: "claimable",
    amount: "$2.10",
    prize: { claim: async () => true, state: "idle" },
    onClaimed: () => undefined,
    ...over,
  };
}

function html(
  status: Props["status"],
  state: Props["prize"]["state"] = "idle",
): string {
  return renderToStaticMarkup(
    <PrizeClaim
      {...props({ status, prize: { claim: async () => true, state } })}
    />,
  );
}

type Button = ReactElement<{ onClick: () => void }>;

function buttons(node: ReactNode): Button[] {
  const found: Button[] = [];
  Children.forEach(node, (child) => {
    if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(child))
      return;
    if (child.type === "button") found.push(child);
    found.push(...buttons(child.props.children));
  });
  return found;
}

describe("PrizeClaim", () => {
  it("offers the claim while the prize waits", () => {
    const out = html("claimable");
    expect(out).toContain("<button");
    expect(out).toContain("[challenge.prev.claim]");
    expect(out).not.toContain('disabled=""');
    expect(out).not.toContain("[challenge.prev.failed]");
  });

  it("locks the button while the claim goes out", () => {
    const out = html("claimable", "claiming");
    expect(out).toContain('disabled=""');
    expect(out).toContain("[challenge.prev.claiming]");
  });

  it("says the claim failed and keeps the button", () => {
    const out = html("claimable", "error");
    expect(out).toContain("[challenge.prev.claim]");
    expect(out).toContain("[challenge.prev.failed]");
  });

  it("shows a claim just sent as on its way, with nothing left to claim", () => {
    const out = html("claimable", "sent");
    expect(out).toContain("[challenge.prev.sent]");
    expect(out).not.toContain("[challenge.prev.claim]");
    expect(out).toContain("[challenge.share]");
  });

  it("shows a claim sent earlier as on its way, without a button", () => {
    const out = html("pending");
    expect(out).toContain("[challenge.prev.sent]");
    expect(out).not.toContain("<button");
  });

  it("shows a paid prize as claimed, with the share", () => {
    const out = html("claimed");
    expect(out).toContain("[challenge.prev.claimed]");
    expect(out).toContain("[challenge.share]");
    expect(out).not.toContain("[challenge.prev.claim]");
  });

  it.each(["unpaid", null, undefined] as const)(
    "asks to check back when the prize is %s, without a button",
    (status) => {
      const out = html(status);
      expect(out).toContain("[challenge.prev.unpaid]");
      expect(out).not.toContain("<button");
    },
  );

  it("claims one prize and reloads once it went out", async () => {
    const claim = vi.fn(async () => true);
    const onClaimed = vi.fn();
    const [button] = buttons(
      PrizeClaim(props({ prize: { claim, state: "idle" }, onClaimed })),
    );
    button.props.onClick();
    await vi.waitFor(() => expect(onClaimed).toHaveBeenCalledTimes(1));
    expect(claim).toHaveBeenCalledWith(1);
  });

  it("does not reload when the claim did not go out", async () => {
    const claim = vi.fn(async () => false);
    const onClaimed = vi.fn();
    const [button] = buttons(
      PrizeClaim(props({ prize: { claim, state: "idle" }, onClaimed })),
    );
    button.props.onClick();
    await claim.mock.results[0].value;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onClaimed).not.toHaveBeenCalled();
  });
});
