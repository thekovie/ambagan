import { SIGNED_IN_PREFIXES } from "@/lib/signed-in-prefixes";

const MAX_LENGTH = 512;
const CONTROL = /[\u0000-\u001f\u007f]|%[01][0-9a-f]|%7f/i;
// Encoded dot, slash or backslash: never legitimate in our own paths, and the usual way to smuggle `..` past a check.
const ENCODED_TRICKS = /%2e|%2f|%5c/i;

/**
 * An in-app destination to return to after signing in, or null. Only a path inside a signed-in area passes, so a
 * crafted `next` can never send someone to another site or to an API route. The fragment is dropped.
 */
export function safeNext(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_LENGTH) return null;
  const value = raw.split("#")[0];
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || CONTROL.test(value)) return null;

  const path = value.split("?")[0];
  if (ENCODED_TRICKS.test(path)) return null;
  if (path.split("/").some((segment) => segment === "." || segment === "..")) return null;
  const inArea = SIGNED_IN_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  return inArea ? value : null;
}

/** Auth.js `redirect` callback: whatever a request asked for, only our own safe destinations (or the sign-in page) come out. */
export function authRedirect(url: string, baseUrl: string): string {
  let target: URL;
  try {
    target = new URL(url, baseUrl);
  } catch {
    return `${baseUrl}/`;
  }
  if (target.origin !== new URL(baseUrl).origin) return `${baseUrl}/`;
  // Sign-out returns here.
  if (target.pathname === "/login") return `${baseUrl}/login`;
  return `${baseUrl}${safeNext(target.pathname + target.search) ?? "/"}`;
}
