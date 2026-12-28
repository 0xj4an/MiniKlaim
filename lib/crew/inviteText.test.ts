import { describe, expect, it } from "vitest";
import { crewInviteText } from "./inviteText";

const t = (k: string) =>
  k === "crew.invite.text" ? "Join my crew" : "When it asks who invited you, type @{name}.";

describe("crewInviteText", () => {
  it("adds how to name the inviter", () => {
    expect(crewInviteText(t, "ada")).toBe("Join my crew. When it asks who invited you, type @ada.");
  });

  it("leaves the @name out of X posts", () => {
    expect(crewInviteText(t, "ada", "x")).toBe("Join my crew");
  });
});
