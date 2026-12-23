import { and, eq, inArray } from "drizzle-orm";
import { ASKING_EMAIL_TYPES } from "@/lib/enums";
import { formatMinor } from "@/lib/money";
import type { Db } from "@/server/db/client";
import { payments, statements, users } from "@/server/db/schema";
import { reminderStatementIds, type QueuedEmail } from "./queue";

const REMINDERS: readonly string[] = ASKING_EMAIL_TYPES;
const DIRECT_OR_TEST = ["TEST", "LOGIN", "INVITATION"];

/** The amount the queued message quotes; undefined for a row that has none (or an unreadable payload). */
function queuedAmount(payload: string): string | undefined {
  try {
    return (JSON.parse(payload) as { amount?: string }).amount;
  } catch {
    return undefined;
  }
}

/** What a REMINDER row lists that is still theirs and still owed, read now. */
export function owedOnReminder(db: Db, email: QueuedEmail) {
  const ids = reminderStatementIds(email.payload);
  if (ids.length === 0 || !email.userId) return [];
  return db
    .select()
    .from(statements)
    .where(and(inArray(statements.id, ids), eq(statements.userId, email.userId), inArray(statements.status, ["UNPAID", "OVERDUE"])))
    .all();
}

/**
 * Messages can wait in the queue for hours (an SMTP outage, a retry delay), and the world moves on meanwhile.
 * This is asked right before sending: it returns why the message is no longer worth sending, or null to send it.
 *
 * - The recipient has been deactivated since it was queued, or their address has changed: never email them.
 * - A reminder whose statement has been paid, put under verification or cancelled since, or whose balance is no longer
 *   the amount it quotes: don't nag.
 * - A confirmation whose payment has been undone since.
 * - An admin's "please verify" whose payment has already been decided: don't send a stale request.
 * Confirmations and results (payment received/approved/declined) are not stale just because the statement moved on.
 */
export function skipReason(db: Db, email: QueuedEmail): string | null {
  if (DIRECT_OR_TEST.includes(email.type)) return null;

  if (email.userId) {
    const recipient = db.select({ isActive: users.isActive, email: users.email }).from(users).where(eq(users.id, email.userId)).get();
    if (recipient && !recipient.isActive) return "The recipient has been deactivated";
    if (recipient && recipient.email !== email.toEmail) return "Their email address has changed";
  }

  // A combined reminder has no single statement: it must not reach the checks below.
  if (email.type === "REMINDER") return owedOnReminder(db, email).length > 0 ? null : "Nothing on this reminder is still owed";

  if (email.type === "PAYMENT_APPROVED") {
    // The dedupe key names the payment ("PAYMENT_APPROVED:<id>", plus a suffix on a resend).
    const paymentId = email.dedupeKey.split(":")[1]?.split("#")[0] ?? "";
    const payment = db.select({ status: payments.status }).from(payments).where(eq(payments.id, paymentId)).get();
    if (payment && payment.status !== "APPROVED") return "That payment has since been undone";
  }

  const needsStatement = REMINDERS.includes(email.type) || email.type === "ADMIN_VERIFY_REQUEST";
  if (needsStatement) {
    // email_log.statement_id is set to NULL if the statement were ever removed.
    const statement = email.statementId
      ? db
          .select({ status: statements.status, outstandingMinor: statements.outstandingMinor, currency: statements.currency })
          .from(statements).where(eq(statements.id, email.statementId)).get()
      : undefined;
    if (!statement) return "The statement no longer exists";
    if (REMINDERS.includes(email.type) && statement.status !== "UNPAID" && statement.status !== "OVERDUE") {
      return "The statement is no longer owed";
    }
    const quoted = REMINDERS.includes(email.type) ? queuedAmount(email.payload) : undefined;
    if (quoted && quoted !== formatMinor(statement.outstandingMinor, statement.currency)) {
      return "The amount owed has changed since this was written";
    }
    if (email.type === "ADMIN_VERIFY_REQUEST" && statement.status !== "UNDER_VERIFICATION") {
      return "That payment has already been decided";
    }
  }
  return null;
}
