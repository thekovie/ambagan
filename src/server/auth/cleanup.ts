import { lt } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { loginCodes, sessions, verificationTokens } from "@/server/db/schema";
import { FAIL_WINDOW_MS } from "./login-code";

/**
 * Removes sessions, sign-in links and sign-in codes that have expired. Auth.js leaves them behind, and it stores a link for every
 * address typed on the login page (including unknown ones), so without this the table slowly accumulates addresses
 * that were never members. Returns how many rows were removed.
 */
export function pruneExpiredAuth(db: Db, now: Date): number {
  const expiredSessions = db.delete(sessions).where(lt(sessions.expires, now)).run().changes;
  const expiredLinks = db.delete(verificationTokens).where(lt(verificationTokens.expires, now)).run().changes;
  // Kept past their 10-minute expiry for the whole failed-try window, or pruning would lift a lockout early.
  const expiredCodes = db.delete(loginCodes).where(lt(loginCodes.createdAt, new Date(now.getTime() - FAIL_WINDOW_MS))).run().changes;
  return expiredSessions + expiredLinks + expiredCodes;
}
