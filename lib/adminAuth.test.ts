import { describe, expect, it } from "vitest";
import { isAdminRequest } from "./adminAuth";

const request = (authorization?: string) =>
  new Request("https://example.test/api/admin/x", {
    headers: authorization ? { authorization } : {},
  });

describe("isAdminRequest", () => {
  it("accepts the right secret", () => {
    expect(isAdminRequest(request("Bearer right"), "right")).toBe(true);
  });

  it("rejects a wrong, partial or missing secret", () => {
    expect(isAdminRequest(request("Bearer wrong"), "right")).toBe(false);
    expect(isAdminRequest(request("Bearer righ"), "right")).toBe(false);
    expect(isAdminRequest(request("Bearer "), "right")).toBe(false);
    expect(isAdminRequest(request(), "right")).toBe(false);
  });

  it("stays closed when no secret is configured", () => {
    expect(isAdminRequest(request("Bearer "), "")).toBe(false);
    expect(isAdminRequest(request("Bearer undefined"), "")).toBe(false);
  });
});
