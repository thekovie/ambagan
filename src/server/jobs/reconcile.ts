import { and, eq, inArray, lte } from "drizzle-orm";
import { generateStatements } from "@/server/billing/generate";
import { daysBetween, manilaDateKey, previousPeriod } from "@/server/billing/period";
import { accruePenalties } from "@/server/billing/penalty";
import { markOverdue } from "@/server/billing/statements";
import type { Db } from "@/server/db/client";
import { emailLogs, statements, subscriptions } from "@/server/db/schema";
import { pruneExpiredAuth } from "@/server/auth/cleanup";
import { notifyReminder, notifyStatementEvent } from "@/server/email/notify";
import { pruneEmails, reminderStatementIds } from "@/server/email/queue";
import { pruneJobRuns } from "./runner";

/** A "new statement" email is still sent for a statement issued this recently (dedupe keeps it to once). */
const NEW_STATEMENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** The first overdue notice comes the day after the due day, then repeats this often, up to a maximum. */
const OVERDUE_REPEAT_DAYS = 7;
const MAX_OVERDUE_NOTICES = 4;
const EMAIL_RETENTION_DAYS = 90;
const JOB_RETENTION_DAYS = 90;

export interface ReconcileSummary {
  /** The Manila billing month this run looked at. */
  period: string;
  created: number;
  markedOverdue: number;
  /** Late penalties that were started or brought up to date. */
  penaltiesUpdated: number;
  /** New-statement and reminder emails newly queued by this run. */
  queued: number;
  prunedEmails: number;
  prunedJobRuns: number;
  /** Expired sessions and sign-in links removed. */
  prunedAuth: number;
  [key: string]: unknown;
}

/** Which reminder, if any, a statement is due for today. `key` makes the notice unique per occurrence. */
function reminderFor(dueAt: Date, today: string): { type: "DUE_TOMORROW" | "DUE_TODAY" | "OVERDUE"; key: string } | null {
  const daysToDue = daysBetween(today, manilaDateKey(dueAt));
  if (daysToDue === 1) return { type: "DUE_TOMORROW", key: "DUE_TOMORROW" };
  if (daysToDue === 0) return { type: "DUE_TODAY", key: "DUE_TODAY" };
  const daysLate = -daysToDue;
  const noticeNumber = (daysLate - 1) / OVERDUE_REPEAT_DAYS;
  if (daysLate >= 1 && Number.isInteger(noticeNumber) && noticeNumber < MAX_OVERDUE_NOTICES) return { type: "OVERDUE", key: `OVERDUE:${daysLate}` };
  return null;
}

type DueReminder = NonNullable<ReturnType<typeof reminderFor>> & { statement: typeof statements.$inferSelect };

/** One person's reminders for today: one goes as its own notice, several are joined into one email. */
function queueReminders(db: Db, userId: string, reminders: DueReminder[], today: string, now: Date): number {
  const sent = (dedupeKey: string) => db.select({ payload: emailLogs.payload }).from(emailLogs).where(eq(emailLogs.dedupeKey, dedupeKey)).get();
  const combinedKey = `DAILY:${userId}:${today}`;
  const combined = sent(combinedKey);
  const listed = new Set(combined ? reminderStatementIds(combined.payload) : []);
  // A second run today must not repeat anything, whether it went alone or inside the combined email.
  const fresh = reminders.filter((r) => !listed.has(r.statement.id) && !sent(`${r.key}:${r.statement.id}`));
  if (fresh.length > 1 && !combined) {
    return Number(notifyReminder(db, { userId, statementIds: fresh.map((r) => r.statement.id), dedupeKey: combinedKey, now }));
  }
  return fresh.filter((r) => notifyStatementEvent(db, { type: r.type, statement: r.statement, dedupeKey: `${r.key}:${r.statement.id}`, now })).length;
}

/**
 * The daily job. Every step is idempotent, so it is safe to run twice, to run late, or to run by hand:
 * 1. issue this month's statements for plans whose issue day has come (catching up after downtime),
 * 2. mark statements overdue once their due day has ended in Manila, and bring late penalties up to date,
 * 3. queue "new statement" and due/overdue reminders, only for statements that still need paying
 *    (never paid, under verification or cancelled ones),
 * 4. prune old email log and job history rows, and expired sessions and sign-in links.
 */
export function reconcile(db: Db, now: Date): ReconcileSummary {
  const today = manilaDateKey(now);
  const period = today.slice(0, 7);
  const dayOfMonth = Number(today.slice(8));

  let created = 0;
  const plans = db.select().from(subscriptions).where(and(eq(subscriptions.isActive, true), eq(subscriptions.kind, "RECURRING"), lte(subscriptions.issueDay, dayOfMonth))).all();
  for (const plan of plans) {
    created += generateStatements(db, { period, now, actorId: null, subscriptionId: plan.id }).created;
  }

  const markedOverdue = markOverdue(db, now);
  const penaltiesUpdated = accruePenalties(db, now);

  let queued = 0;
  const due = new Map<string, DueReminder[]>();
  const owing = db.select().from(statements).where(inArray(statements.status, ["UNPAID", "OVERDUE"])).all();
  for (const statement of owing) {
    // Only recent months are announced: a back-filled old month would read as news from the past.
    if (statement.period >= previousPeriod(period) && statement.issuedAt.getTime() >= now.getTime() - NEW_STATEMENT_WINDOW_MS) {
      queued += Number(notifyStatementEvent(db, { type: "SOA_GENERATED", statement, dedupeKey: `SOA_GENERATED:${statement.id}`, now }));
    }
    const reminder = reminderFor(statement.dueAt, today);
    if (reminder) due.set(statement.userId, [...(due.get(statement.userId) ?? []), { ...reminder, statement }]);
  }
  for (const [userId, reminders] of due) queued += queueReminders(db, userId, reminders, today, now);

  return {
    period,
    created,
    markedOverdue,
    penaltiesUpdated,
    queued,
    prunedEmails: pruneEmails(db, now, EMAIL_RETENTION_DAYS),
    prunedJobRuns: pruneJobRuns(db, now, JOB_RETENTION_DAYS),
    prunedAuth: pruneExpiredAuth(db, now),
  };
}
