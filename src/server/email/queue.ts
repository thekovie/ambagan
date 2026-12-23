import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, inArray, lt, lte, max } from "drizzle-orm";
import { ASKING_EMAIL_TYPES, type EmailStatus, type EmailType } from "@/lib/enums";
import { recordAudit } from "@/server/audit";
import type { Db } from "@/server/db/client";
import { emailLogs, statements, users } from "@/server/db/schema";

export type QueuedEmail = typeof emailLogs.$inferSelect;

/** A message is tried this many times in total before it is marked FAILED. */
export const MAX_ATTEMPTS = 5;
/** Wait before retry after attempt 1, 2, 3, 4: 1 min, 5 min, 30 min, 2 h. */
export const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
/** How long a claimed message is "in flight". If the sender crashes, it becomes claimable again after this. */
export const LEASE_MS = 10 * 60_000;
const MAX_ERROR_LENGTH = 500;

/**
 * Sign-in and invitation mail is sent directly (the sender needs the outcome now, and the one-time link
 * is a secret that must not sit in the database). It is logged without the link and can't be resent.
 */
const DIRECT_TYPES: EmailType[] = ["LOGIN", "INVITATION"];

const asDb = (tx: unknown) => tx as Db;

interface EnqueueInput {
  type: EmailType;
  toEmail: string;
  subject: string;
  /** Pre-formatted strings the template needs; rendered at send time. */
  payload: Record<string, string>;
  /** Identifies the event, so a retry or a re-run can never queue it twice, e.g. "SOA_GENERATED:<statementId>". */
  dedupeKey: string;
  userId?: string | null;
  statementId?: string | null;
  now?: Date;
}

export type EnqueueResult = { queued: true; id: string } | { queued: false };

/** Adds a message to the queue. A repeated dedupe key is silently ignored. */
export function enqueueEmail(db: Db, input: EnqueueInput): EnqueueResult {
  const now = input.now ?? new Date();
  const row = db
    .insert(emailLogs)
    .values({
      type: input.type,
      toEmail: input.toEmail,
      subject: input.subject,
      payload: JSON.stringify(input.payload),
      dedupeKey: input.dedupeKey,
      userId: input.userId ?? null,
      statementId: input.statementId ?? null,
      nextAttemptAt: now,
      createdAt: now,
    })
    .onConflictDoNothing({ target: emailLogs.dedupeKey })
    .returning({ id: emailLogs.id })
    .get();
  return row ? { queued: true, id: row.id } : { queued: false };
}

/**
 * Takes up to `limit` due messages, oldest first, marking them SENDING with a lease. Messages left
 * SENDING by a crashed process come back after the lease expires. Immediate transaction: two
 * workers can never claim the same message.
 */
export function claimDueEmails(db: Db, now: Date, limit: number): QueuedEmail[] {
  return db.transaction((tx) => {
    const t = asDb(tx);
    // A message that was claimed MAX_ATTEMPTS times and never finished kept crashing its sender: stop retrying it.
    t.update(emailLogs)
      .set({ status: "FAILED", lastError: "The sender stopped before finishing" })
      .where(and(eq(emailLogs.status, "SENDING"), gte(emailLogs.attempts, MAX_ATTEMPTS), lte(emailLogs.nextAttemptAt, now)))
      .run();
    const due = t
      .select()
      .from(emailLogs)
      .where(and(inArray(emailLogs.status, ["PENDING", "SENDING"]), lte(emailLogs.nextAttemptAt, now)))
      .orderBy(asc(emailLogs.nextAttemptAt), asc(emailLogs.createdAt))
      .limit(limit)
      .all();
    return due.map((row) =>
      t
        .update(emailLogs)
        .set({ status: "SENDING", attempts: row.attempts + 1, nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
        .where(eq(emailLogs.id, row.id))
        .returning()
        .get(),
    );
  }, { behavior: "immediate" });
}

/**
 * SENT means the SMTP server accepted the message. We never claim "delivered": SMTP gives no
 * delivery confirmation.
 */
export function markEmailSent(db: Db, id: string, now: Date, listed: string[] = []): void {
  db.transaction((tx) => {
    const t = asDb(tx);
    const row = t.update(emailLogs).set({ status: "SENT", sentAt: now, lastError: null }).where(eq(emailLogs.id, id)).returning().get();
    if (!row || listed.length === 0) return;
    // Not if their address changed while this was going out: the new one hasn't been emailed.
    const stillTheirs = t.select({ id: users.id }).from(users).where(eq(users.email, row.toEmail));
    t.update(statements).set({ lastEmailedAt: now }).where(and(inArray(statements.id, listed), inArray(statements.userId, stillTheirs))).run();
  }, { behavior: "immediate" });
}

/** The statements a queued REMINDER row lists; none for an unreadable or erased payload. */
export function reminderStatementIds(payload: string): string[] {
  try {
    const ids = (JSON.parse(payload) as { statementIds?: unknown } | null)?.statementIds;
    return typeof ids === "string" && ids ? ids.split(",") : [];
  } catch {
    return [];
  }
}

/** Statements with an asking email still waiting to go to the person's current address. */
export function statementsOnTheWay(db: Db): Set<string> {
  const rows = db
    .select({ statementId: emailLogs.statementId, payload: emailLogs.payload })
    .from(emailLogs)
    .innerJoin(users, and(eq(users.id, emailLogs.userId), eq(users.email, emailLogs.toEmail)))
    .where(and(inArray(emailLogs.status, ["PENDING", "SENDING"]), inArray(emailLogs.type, [...ASKING_EMAIL_TYPES])))
    .all();
  return new Set(rows.flatMap((row) => (row.statementId ? [row.statementId] : reminderStatementIds(row.payload))));
}

/** The message was not sent because it stopped being relevant. Final: it is never retried. */
export function markEmailSkipped(db: Db, id: string, reason: string): void {
  db.update(emailLogs).set({ status: "SKIPPED", lastError: reason.slice(0, MAX_ERROR_LENGTH) }).where(eq(emailLogs.id, id)).run();
}

/** Schedules a retry with backoff, or marks the message FAILED once attempts are used up. */
export function markEmailFailed(db: Db, id: string, error: string, now: Date): "retrying" | "failed" {
  const row = db.select().from(emailLogs).where(eq(emailLogs.id, id)).get();
  if (!row) return "failed";
  const lastError = error.slice(0, MAX_ERROR_LENGTH);

  if (row.attempts >= MAX_ATTEMPTS) {
    db.update(emailLogs).set({ status: "FAILED", lastError }).where(eq(emailLogs.id, id)).run();
    return "failed";
  }
  const wait = BACKOFF_MS[Math.min(row.attempts, BACKOFF_MS.length) - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1];
  db.update(emailLogs)
    .set({ status: "PENDING", lastError, nextAttemptAt: new Date(now.getTime() + wait) })
    .where(eq(emailLogs.id, id))
    .run();
  return "retrying";
}

/** Logs a directly sent message (sign-in, invitation) so the admin can see it. Never stores the link. */
export function recordDirectEmail(
  db: Db,
  input: { type: "LOGIN" | "INVITATION"; toEmail: string; subject: string; userId?: string | null; error?: string; now?: Date },
): void {
  const now = input.now ?? new Date();
  db.insert(emailLogs)
    .values({
      type: input.type,
      toEmail: input.toEmail,
      subject: input.subject,
      payload: "{}",
      dedupeKey: `${input.type}:${randomUUID()}`,
      userId: input.userId ?? null,
      status: input.error ? "FAILED" : "SENT",
      attempts: 1,
      lastError: input.error?.slice(0, MAX_ERROR_LENGTH) ?? null,
      sentAt: input.error ? null : now,
      nextAttemptAt: now,
      createdAt: now,
    })
    .run();
}

/** Admin "send now": messages waiting out a retry delay become due immediately. Returns how many. */
export function releaseBackoff(db: Db, now: Date): number {
  return db
    .update(emailLogs)
    .set({ nextAttemptAt: now })
    .where(and(eq(emailLogs.status, "PENDING"), gt(emailLogs.nextAttemptAt, now)))
    .run().changes;
}

/** Retention: finished messages hold addresses, subjects and decline reasons, so they are not kept forever. */
export function pruneEmails(db: Db, now: Date, olderThanDays: number): number {
  const cutoff = new Date(now.getTime() - olderThanDays * 24 * 60 * 60 * 1000);
  return db
    .delete(emailLogs)
    .where(and(inArray(emailLogs.status, ["SENT", "FAILED", "SKIPPED"]), lt(emailLogs.createdAt, cutoff)))
    .run().changes;
}

export interface ProcessResult {
  sent: number;
  retrying: number;
  failed: number;
  /** Messages that were no longer worth sending (see relevance.ts). */
  skipped: number;
}

/** What a sender returns: a reason to skip the message, or (once sent) the statements it asked money for. */
export type DeliverOutcome = void | { skip: string } | { listed: string[] };

/**
 * Sends everything that is due through `deliver`. A failure is recorded and retried later; it
 * never stops the other messages and never touches billing or payment data.
 */
export async function processQueue(
  db: Db,
  deliver: (email: QueuedEmail) => Promise<DeliverOutcome>,
  options: { now?: Date; limit?: number } = {},
): Promise<ProcessResult> {
  const clock = () => options.now ?? new Date();
  const result: ProcessResult = { sent: 0, retrying: 0, failed: 0, skipped: 0 };

  for (const email of claimDueEmails(db, clock(), options.limit ?? 20)) {
    let failure: string | undefined;
    let skip: string | undefined;
    let listed: string[] = [];
    try {
      const outcome = await deliver(email);
      if (outcome && "skip" in outcome) skip = outcome.skip;
      else if (outcome) listed = outcome.listed;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }

    // Recording the outcome is separate from sending: a database hiccup here must not turn a message the
    // server already accepted into a retry, nor stop the rest of the batch.
    try {
      if (skip !== undefined) {
        markEmailSkipped(db, email.id, skip);
        result.skipped += 1;
      } else if (failure === undefined) {
        markEmailSent(db, email.id, clock(), listed);
        result.sent += 1;
      } else {
        result[markEmailFailed(db, email.id, failure, clock()) === "failed" ? "failed" : "retrying"] += 1;
      }
    } catch (error) {
      console.error("Could not record an email result", error instanceof Error ? error.message : error);
    }
  }
  return result;
}

export type ResendResult =
  | { ok: true; id: string }
  | { ok: false; error: "NOT_FOUND" | "NOT_RESENDABLE" | "STILL_ACTIVE" };

/**
 * Admin action: queue a fresh copy of a finished (sent or failed) notification. The original stays
 * as history. Sign-in and invitation links can't be resent: the one-time link is gone, so send a new invitation.
 */
export function resendEmail(db: Db, id: string, now: Date, actorId?: string): ResendResult {
  const row = db.select().from(emailLogs).where(eq(emailLogs.id, id)).get();
  if (!row) return { ok: false, error: "NOT_FOUND" };
  if (DIRECT_TYPES.includes(row.type)) return { ok: false, error: "NOT_RESENDABLE" };
  if (row.status === "PENDING" || row.status === "SENDING") return { ok: false, error: "STILL_ACTIVE" };

  // Their address now: the one on the old row may be the typo that has since been corrected.
  const person = row.userId ? db.select({ email: users.email }).from(users).where(eq(users.id, row.userId)).get() : undefined;
  const queued = enqueueEmail(db, {
    type: row.type,
    toEmail: person?.email ?? row.toEmail,
    subject: row.subject,
    payload: JSON.parse(row.payload) as Record<string, string>,
    dedupeKey: `${row.dedupeKey}#resend-${now.getTime()}`,
    userId: row.userId,
    statementId: row.statementId,
    now,
  });
  if (!queued.queued) return { ok: false, error: "STILL_ACTIVE" };
  if (actorId) recordAudit(db, { actorId, action: "email.resent", entityType: "email_log", entityId: row.id, metadata: { type: row.type } });
  return { ok: true, id: queued.id };
}

export function listEmails(db: Db, options: { status?: EmailStatus; limit: number }): QueuedEmail[] {
  return db
    .select()
    .from(emailLogs)
    .where(options.status ? eq(emailLogs.status, options.status) : undefined)
    .orderBy(desc(emailLogs.createdAt), desc(emailLogs.id))
    .limit(options.limit)
    .all();
}

export function emailCounts(db: Db): Record<EmailStatus, number> {
  const counts: Record<EmailStatus, number> = { PENDING: 0, SENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0 };
  for (const row of db.select({ status: emailLogs.status, n: count() }).from(emailLogs).groupBy(emailLogs.status).all()) {
    counts[row.status] = row.n;
  }
  return counts;
}

/** Past this long beyond its due time, a waiting message means the sender is stopped or blocked (retries are scheduled in the future). */
export const STUCK_AFTER_MS = 15 * 60_000;

/**
 * `failed`: FAILED messages whose last attempt came after the latest SENT one, so it clears once mail flows again (a resend
 * queues a new row). The last claim leaves `nextAttemptAt` at claim + lease, so the lease is added to the last send to
 * compare like with like; `createdAt` would hide a failure behind any mail sent during its hours of retries.
 * `stuck`: still PENDING or SENDING well past its next attempt.
 */
export function emailHealth(db: Db, now: Date): { failed: number; stuck: number } {
  const lastSent = db.select({ at: max(emailLogs.sentAt) }).from(emailLogs).where(eq(emailLogs.status, "SENT")).get()?.at ?? null;
  const failed = db
    .select({ n: count() })
    .from(emailLogs)
    .where(and(eq(emailLogs.status, "FAILED"), lastSent ? gt(emailLogs.nextAttemptAt, new Date(lastSent.getTime() + LEASE_MS)) : undefined))
    .get()?.n;
  const stuck = db
    .select({ n: count() })
    .from(emailLogs)
    .where(and(inArray(emailLogs.status, ["PENDING", "SENDING"]), lt(emailLogs.nextAttemptAt, new Date(now.getTime() - STUCK_AFTER_MS))))
    .get()?.n;
  return { failed: failed ?? 0, stuck: stuck ?? 0 };
}
