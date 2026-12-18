import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ErrorView } from "@/components/error-view";
import { errorDigest } from "@/lib/error-digest";
import { onRequestError } from "@/instrumentation";

describe("ErrorView", () => {
  const secret = Object.assign(new Error("secret stack"), { digest: "abc123" });

  it("shows the digest and never the message", () => {
    const html = renderToStaticMarkup(createElement(ErrorView, { home: "/", digest: errorDigest(secret), onRetry: () => {} }));
    expect(html).toContain("abc123");
    expect(html).not.toContain("secret");
    expect(html).toContain("Try again");
  });

  it("says Take me home at the root and Go to dashboard in a shell", () => {
    const root = renderToStaticMarkup(createElement(ErrorView, { home: "/", onRetry: () => {} }));
    const shell = renderToStaticMarkup(createElement(ErrorView, { inShell: true, home: "/admin/dashboard", onRetry: () => {} }));
    expect(root).toContain("Take me home");
    expect(shell).toContain("Go to dashboard");
    expect(shell).toContain('href="/admin/dashboard"');
    expect(root).not.toContain("Reference");
  });

  it("reads no digest from a thrown non-Error", () => {
    expect(errorDigest("boom")).toBeUndefined();
    expect(errorDigest(new Error("x"))).toBeUndefined();
  });
});

describe("onRequestError", () => {
  it("logs digest, method, route pattern, type, message and stack, and nothing from the address or headers", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("db locked"), { digest: "d1g" });
    const request = { method: "POST", path: "/s/SECRETTOKEN?token=SECRETTOKEN", headers: { cookie: "session=SECRETCOOKIE" } };
    onRequestError(err, request, { routePath: "/s/[token]", routeType: "action" });
    const logged = spy.mock.calls.flat().join(" ");
    spy.mockRestore();
    expect(logged).toContain("[request-error] d1g POST /s/[token] action db locked");
    expect(logged).toContain("Error: db locked");
    expect(logged).not.toContain("SECRET");
  });
});
