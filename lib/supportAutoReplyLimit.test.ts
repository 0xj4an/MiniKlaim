import { beforeEach, describe, expect, it } from "vitest";
import {
  AUTO_REPLY_LIMITS,
  allowAutoReply,
  recipientKey,
  resetAutoReplyLimit,
} from "./supportAutoReplyLimit";

const HOUR = 60 * 60 * 1000;

describe("support auto-reply limits", () => {
  beforeEach(() => resetAutoReplyLimit());

  it("treats one inbox written several ways as one recipient", () => {
    expect(recipientKey(" Victim+x@Example.com ")).toBe("victim@example.com");
    expect(recipientKey("v.i.c.t.i.m+1@googlemail.com")).toBe("victim@gmail.com");
    expect(recipientKey("V.ictim@gmail.com")).toBe("victim@gmail.com");
  });

  it("caps one recipient at 3 an hour, whatever IP asks", () => {
    const now = 1_000_000_000;
    for (let i = 0; i < 3; i++) {
      expect(allowAutoReply(`victim+${i}@example.com`, `10.0.0.${i}`, now).ok).toBe(true);
    }
    expect(allowAutoReply("VICTIM@example.com", "10.0.0.99", now)).toEqual({
      ok: false,
      why: "recipient",
    });
    // Next hour: allowed again, until the daily cap of 5.
    expect(allowAutoReply("victim@example.com", "10.0.1.1", now + HOUR).ok).toBe(true);
    expect(allowAutoReply("victim@example.com", "10.0.1.2", now + HOUR).ok).toBe(true);
    expect(allowAutoReply("victim@example.com", "10.0.1.3", now + 2 * HOUR)).toEqual({
      ok: false,
      why: "recipient",
    });
  });

  it("caps one IP at 5 an hour across addresses", () => {
    const now = 1_000_000_000;
    for (let i = 0; i < 5; i++) {
      expect(allowAutoReply(`p${i}@example.com`, "1.2.3.4", now).ok).toBe(true);
    }
    expect(allowAutoReply("p9@example.com", "1.2.3.4", now)).toEqual({
      ok: false,
      why: "ip",
    });
  });

  it("stops everything at the daily ceiling", () => {
    const now = 1_000_000_000;
    for (let i = 0; i < AUTO_REPLY_LIMITS.globalPerDay; i++) {
      expect(allowAutoReply(`p${i}@example.com`, `ip-${i}`, now).ok).toBe(true);
    }
    expect(allowAutoReply("new@example.com", "ip-new", now)).toEqual({
      ok: false,
      why: "global",
    });
  });

  it("a refused reply does not use up the IP's allowance", () => {
    const now = 1_000_000_000;
    for (let i = 0; i < 3; i++) allowAutoReply("victim@example.com", `ip-${i}`, now);
    for (let i = 0; i < 10; i++) allowAutoReply("victim@example.com", "5.5.5.5", now);
    expect(allowAutoReply("me@example.com", "5.5.5.5", now).ok).toBe(true);
  });
});
