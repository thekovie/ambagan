import { createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { loginCodes, verificationTokens } from "@/server/db/schema";

export const CODE_TTL_MS = 10 * 60_000;
export const RESEND_COOLDOWN_MS = 60_000;
export const MAX_CODE_ATTEMPTS = 5;
/** Wrong tries across every code issued to one address in this window; resending cannot reset it. */
export const FAIL_WINDOW_MS = 15 * 60_000;
export const MAX_FAILS_PER_EMAIL = 10;
/** Long enough for one browser round trip: the hand-off token is redeemed immediately and only once. */
export const HANDOFF_TTL_MS = 60_000;

const asDb = (tx: unknown) => tx as Db;

export function generateCode(random: () => number = () => randomInt(0, 1_000_000)): string {
  return String(random()).padStart(6, "0");
}

/** Keyed hash (HKDF subkey of the app secret, as for share links); bound to the address so a code is useless elsewhere. */
function hashCode(secret: string, email: string, code: string): Buffer {
  const key = Buffer.from(hkdfSync("sha256", secret, "", "ambagan/login-code/v1", 32));
  return createHmac("sha256", key).update(`${email}:${code}`).digest();
}

export function latestCodeCreatedAt(db: Db, email: string): Date | undefined {
  return db.select({ at: loginCodes.createdAt }).from(loginCodes).where(eq(loginCodes.email, email)).orderBy(desc(loginCodes.createdAt)).limit(1).get()?.at;
}

/** Seconds left of the resend cooldown. A row exists for every address that asked, so this never reveals who is a member. */
export function secondsUntilResend(db: Db, email: string, now: Date): number {
  const last = latestCodeCreatedAt(db, email);
  return last ? Math.max(0, Math.ceil((last.getTime() + RESEND_COOLDOWN_MS - now.getTime()) / 1000)) : 0;
}

/**
 * Records a fresh code for an address (known or not, so the reply never differs) and retires the older ones.
 * Returns the code, or null while the 60 second cooldown since the last request is running.
 */
export function issueLoginCode(db: Db, email: string, now: Date, secret: string, generate?: () => number): string | null {
  return db.transaction((tx) => {
    const t = asDb(tx);
    const last = latestCodeCreatedAt(t, email);
    if (last && now.getTime() - last.getTime() < RESEND_COOLDOWN_MS) return null;
    t.update(loginCodes).set({ invalidatedAt: now }).where(and(eq(loginCodes.email, email), isNull(loginCodes.consumedAt), isNull(loginCodes.invalidatedAt))).run();
    const code = generateCode(generate);
    t.insert(loginCodes)
      .values({ email, codeHash: hashCode(secret, email, code).toString("hex"), expiresAt: new Date(now.getTime() + CODE_TTL_MS), createdAt: now })
      .run();
    return code;
  }, { behavior: "immediate" });
}

/**
 * Checks a code against the address's newest open one. A try is counted before it is compared, in one write
 * transaction, so parallel guesses cannot beat the limit. Every refusal looks the same to the caller.
 */
export function verifyLoginCode(db: Db, email: string, code: string, now: Date, secret: string): boolean {
  const given = hashCode(secret, email, code);
  return db.transaction((tx) => {
    const t = asDb(tx);
    const failed = t
      .select({ n: sql<number>`coalesce(sum(${loginCodes.attempts} - (${loginCodes.consumedAt} is not null)), 0)` })
      .from(loginCodes)
      .where(and(eq(loginCodes.email, email), gt(loginCodes.createdAt, new Date(now.getTime() - FAIL_WINDOW_MS))))
      .get()?.n ?? 0;
    if (failed >= MAX_FAILS_PER_EMAIL) return false;

    const open = t
      .select()
      .from(loginCodes)
      .where(and(eq(loginCodes.email, email), isNull(loginCodes.consumedAt), isNull(loginCodes.invalidatedAt), gt(loginCodes.expiresAt, now)))
      .orderBy(desc(loginCodes.createdAt))
      .limit(1)
      .get();
    if (!open) return false;

    const counted = t
      .update(loginCodes)
      .set({ attempts: sql`${loginCodes.attempts} + 1` })
      .where(and(eq(loginCodes.id, open.id), sql`${loginCodes.attempts} < ${MAX_CODE_ATTEMPTS}`))
      .run().changes;
    if (counted === 0 || !timingSafeEqual(given, Buffer.from(open.codeHash, "hex"))) return false;

    // Single use: only the first of two identical requests flips this.
    return t.update(loginCodes).set({ consumedAt: now }).where(and(eq(loginCodes.id, open.id), isNull(loginCodes.consumedAt))).run().changes === 1;
  }, { behavior: "immediate" });
}

/**
 * After a correct code: a one-minute, single-use token in the exact shape Auth.js stores for its own emailed links
 * (sha256 of token + secret), so its unmodified callback creates the session. Hashed with the same secret as buildConfig.
 */
export function mintHandoffToken(db: Db, email: string, now: Date, secret: string): string {
  const token = randomBytes(32).toString("hex");
  db.insert(verificationTokens)
    .values({ identifier: email, token: createHash("sha256").update(`${token}${secret}`).digest("hex"), expires: new Date(now.getTime() + HANDOFF_TTL_MS) })
    .run();
  return token;
}
