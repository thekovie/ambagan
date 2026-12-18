import { describe, expect, it, vi } from "vitest";

let nextPath: string | null = null;
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(nextPath ? { "x-next-path": nextPath } : {}) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/server/auth/config", () => ({ auth: async () => null }));

describe("a stale or missing session is sent to sign-in with its destination", () => {
  it.each([
    ["/statements/abc?x=1", "REDIRECT /login?next=%2Fstatements%2Fabc%3Fx%3D1"],
    ["//evil.com", "REDIRECT /login"],
    [null, "REDIRECT /login"],
  ])("requireUser and requireAdmin with %j", async (path, expected) => {
    nextPath = path;
    const { requireAdmin, requireUser } = await import("@/server/auth/session");
    await expect(requireUser()).rejects.toThrow(expected);
    await expect(requireAdmin()).rejects.toThrow(expected);
  });
});
