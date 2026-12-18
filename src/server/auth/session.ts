import "server-only";
import type { Session } from "next-auth";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { canAccess } from "./roles";
import { auth } from "./config";
import { safeNext } from "./safe-next";

export type SessionUser = Session["user"];

/** Current user for this request (deduplicated per render), or null. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  // A deactivated member with a live cookie is treated as signed out (avoids a /login <-> /dashboard loop).
  return session?.user?.isActive ? session.user : null;
});

/** Sign-in page that returns here afterwards. The path comes from the proxy's `x-next-path` header, and is re-validated. */
export async function loginPath(): Promise<string> {
  const next = safeNext((await headers()).get("x-next-path"));
  return next ? `/login?next=${encodeURIComponent(next)}` : "/login";
}

/**
 * Server-side gate for member pages and actions. Never rely on the proxy redirect alone:
 * it only checks that a cookie exists.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!canAccess(user, "MEMBER")) redirect(await loginPath());
  return user as SessionUser;
}

/** Admin gate. Signed-in non-admins get a 404 so admin routes are not discoverable. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user || !user.isActive) redirect(await loginPath());
  if (!canAccess(user, "ADMIN")) notFound();
  return user;
}
