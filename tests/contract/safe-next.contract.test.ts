// Contract scenarios N-xx: destination validation and the Auth.js redirect callback.
import { describe, expect, it } from "vitest";
import { authRedirect, safeNext } from "@/server/auth/safe-next";

const OK: [string, string | null][] = [
  ["/dashboard", "/dashboard"],
  ["/statements/abc", "/statements/abc"],
  ["/statements/abc?tab=1&x=%20y", "/statements/abc?tab=1&x=%20y"],
  ["/statements/abc#section", "/statements/abc"], // fragment stripped
  ["/payments", "/payments"],
  ["/payments/123", "/payments/123"],
  ["/pay", "/pay"],
  ["/pay/xyz", "/pay/xyz"],
  ["/admin/payments", "/admin/payments"],
  ["/settings", "/settings"],
  ["/guide", "/guide"],
];
const BAD: string[] = [
  "//evil.com", "//evil.com/dashboard", "///evil.com", "/\\evil.com", "/\\\\evil.com", "\\evil.com", "\\\\evil.com",
  "https://evil.com", "http://evil.com/dashboard", "javascript:alert(1)", "data:text/html,x", "evil.com", "dashboard", "",
  " /dashboard", "\t/dashboard", "/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "/dashboard\r\nSet-Cookie: a=b", "/dashboard\u0000", "/dash\u0007board",
  "/dashboard%0d%0aX: y", "/dashboard%0a", "/dashboard%00", "/dashboard%09", "/dashboard%7f",
  "/api/auth/signout", "/api/x", "/api/health", "/login", "/login/error", "/invite/abc", "/s/abc", "/",
  "/statements/../api/x", "/statements/./../api", "/statements/..", "/statements/%2e%2e/api", "/statements/%2E%2E/api", "/statements/.%2e/api",
  "/statements/%2e./api", "/statements%2f..%2fapi", "/statements/%2f%2fevil.com", "/statements/abc%5c..%5capi", "/statements/a%2fb",
  "/paymentsx", "/payment", "/payments-evil", "/paymentsevil/x", "/pays", "/administrator", "/dashboards", "/guidebook", "/settingsx", "/statementsx",
  "/dashboard/../../api", "/admin/../api/x", "/DASHBOARD", "/Admin/payments",
  "/" + "a".repeat(600), "/dashboard?" + "a".repeat(600),
];
const NON_STRING: unknown[] = [undefined, null, 5, {}, [], ["/dashboard"], true];

describe("N-01 safeNext accepts signed-in-area paths on a segment boundary", () => {
  it.each(OK)("%s", (input, out) => expect(safeNext(input)).toBe(out));
});
describe("N-02 safeNext rejects open-redirect, API, traversal, encoding and control-char vectors", () => {
  it.each(BAD.map((b) => [JSON.stringify(b).slice(0, 70), b]))("%s", (_l, input) => expect(safeNext(input)).toBeNull());
  it.each(NON_STRING.map((v) => [JSON.stringify(v) ?? "undefined", v]))("non-string %s", (_l, input) => expect(safeNext(input)).toBeNull());
  it("512 chars is allowed, 513 is not", () => {
    const ok = "/dashboard/" + "a".repeat(512 - "/dashboard/".length);
    expect(ok.length).toBe(512);
    expect(safeNext(ok)).toBe(ok);
    expect(safeNext(ok + "a")).toBeNull();
  });
});

const BASE = "http://localhost:3300";
describe("N-03 Auth.js redirect callback", () => {
  const cases: [string, string][] = [
    ["/statements/abc", `${BASE}/statements/abc`],
    [`${BASE}/statements/abc?x=1`, `${BASE}/statements/abc?x=1`], // absolute same-origin (emailed link) is accepted
    [`${BASE}`, `${BASE}/`],
    ["/", `${BASE}/`],
    ["/login", `${BASE}/login`], // sign-out
    [`${BASE}/login`, `${BASE}/login`],
    ["https://evil.com/dashboard", `${BASE}/`],
    ["//evil.com", `${BASE}/`],
    ["/\\evil.com", `${BASE}/`],
    ["//evil.com/statements/abc", `${BASE}/`],
    ["http://localhost:3301/dashboard", `${BASE}/`],
    ["http://localhost.evil.com/dashboard", `${BASE}/`],
    [`${BASE}@evil.com/dashboard`, `${BASE}/`],
    ["javascript:alert(1)", `${BASE}/`],
    ["/api/auth/signout", `${BASE}/`],
    ["/api/x", `${BASE}/`],
    ["/statements/../api/x", `${BASE}/`],
    ["/statements/%2e%2e/api/x", `${BASE}/`],
    ["/paymentsx", `${BASE}/`],
    ["/login/error", `${BASE}/`],
    ["", `${BASE}/`],
    ["/admin/payments", `${BASE}/admin/payments`], // not role-aware here: the page itself refuses members
  ];
  it.each(cases)("%s", (input, out) => expect(authRedirect(input, BASE)).toBe(out));
});
