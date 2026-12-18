import { describe, expect, it } from "vitest";
import { authRedirect, safeNext } from "@/server/auth/safe-next";

describe("safeNext", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/statements/abc-123", "/statements/abc-123"],
    ["/statements/abc?tab=pay", "/statements/abc?tab=pay"],
    ["/admin/payments", "/admin/payments"],
    ["/pay", "/pay"],
    ["/dashboard#section", "/dashboard"],
  ])("keeps %s", (raw, expected) => expect(safeNext(raw)).toBe(expected));

  it.each([
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "evil.com",
    "",
    "/",
    "/api/auth/signout",
    "/login",
    "/dashboardx",
    "/paypal",
    "/statements/../api/x",
    "/statements/./x",
    "/statements/%2e%2e/api",
    "/statements/%2E%2e/api",
    "/statements%2f..%2fapi",
    "/statements/%5c..",
    "/dashboard\nSet-Cookie: x=1",
    "/dashboard\t//evil.com",
    "/dashboard%0d%0a",
    "/dashboard%00",
    `/dashboard/${"a".repeat(600)}`,
  ])("refuses %j", (raw) => expect(safeNext(raw)).toBeNull());

  it("refuses anything that is not a string", () => {
    for (const raw of [undefined, null, 5, ["/dashboard"], {}]) expect(safeNext(raw)).toBeNull();
  });
});

describe("authRedirect (Auth.js redirect callback)", () => {
  const base = "https://app.example.com";

  it("keeps a safe destination, relative or absolute on our own origin", () => {
    expect(authRedirect("/statements/abc", base)).toBe(`${base}/statements/abc`);
    expect(authRedirect(`${base}/payments?x=1`, base)).toBe(`${base}/payments?x=1`);
  });

  it("falls back to the role-based home for anything else", () => {
    for (const url of ["https://evil.com/dashboard", "//evil.com", "/\\evil.com", "/api/auth/signout", "/", base, "javascript:alert(1)"]) {
      expect(authRedirect(url, base), url).toBe(`${base}/`);
    }
  });

  it("lets sign-out return to the sign-in page", () => {
    expect(authRedirect("/login", base)).toBe(`${base}/login`);
  });
});
