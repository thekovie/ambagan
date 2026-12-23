import { and, desc, eq, gt } from "drizzle-orm";
import { statementTitle } from "@/lib/statement-view";
import type { Db } from "@/server/db/client";
import { paymentMethods, payments, statements, users } from "@/server/db/schema";
import { paymentSummaries, settlementFor } from "./received";

export interface Acknowledgment {
  paymentId: string;
  statementId: string;
  memberName: string;
  /** The statement's reference. */
  reference: string;
  /** The payment's own reference; null for cash and the like. */
  transactionRef: string | null;
  /** "Dinner" for an ambag, "Spotify · October 2026" for a plan. */
  title: string;
  currency: string;
  /** What the admin approved as received. */
  amountMinor: number;
  paidOn: Date | null;
  method: string | null;
  status: "APPROVED" | "REVERSED";
  /** Forgiven with this payment; the newest one also carries waivers recorded on their own. */
  waivedMinor: number;
  /** Paid beyond what was due; only on the newest payment of the statement. */
  overpaidMinor: number;
  /** Still owed on the statement today. */
  remainingMinor: number;
}

/** Never selects the payer's name or the admin's note. Pending, declined and waiver-only rows are not found. */
function read(db: Db, paymentId: string, owner: ReturnType<typeof eq>): Acknowledgment | null {
  const row = db
    .select({
      statement: statements,
      name: users.name,
      email: users.email,
      label: paymentMethods.label,
      payment: {
        id: payments.id,
        amountMinor: payments.amountMinor,
        waivedMinor: payments.waivedMinor,
        status: payments.status,
        transactionRef: payments.transactionRef,
        transactionDate: payments.transactionDate,
        sendingApp: payments.sendingApp,
      },
    })
    .from(payments)
    .innerJoin(statements, eq(statements.id, payments.statementId))
    .innerJoin(users, eq(users.id, statements.userId))
    .leftJoin(paymentMethods, eq(paymentMethods.id, payments.destinationMethodId))
    .where(and(eq(payments.id, paymentId), owner, gt(payments.amountMinor, 0)))
    .get();
  if (!row) return null;
  const { payment, statement } = row;
  if (payment.status !== "APPROVED" && payment.status !== "REVERSED") return null;

  const newest = db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.statementId, statement.id), eq(payments.status, "APPROVED"), gt(payments.amountMinor, 0)))
    .orderBy(desc(payments.reviewedAt), desc(payments.submittedAt), desc(payments.id))
    .limit(1)
    .get();
  const isNewest = newest?.id === payment.id;
  const waivedAlone = isNewest
    ? (paymentSummaries(db, [statement.id]).get(statement.id)?.payments ?? []).filter((p) => p.kind === "waiver" && p.status === "APPROVED").reduce((sum, p) => sum + p.waivedMinor, 0)
    : 0;
  return {
    paymentId: payment.id,
    statementId: statement.id,
    memberName: row.name?.trim() || row.email,
    reference: statement.reference,
    transactionRef: payment.transactionRef,
    title: statement.billId ? statement.subscriptionName : statementTitle(statement),
    currency: statement.currency,
    amountMinor: payment.amountMinor,
    paidOn: payment.transactionDate,
    method: row.label ?? (payment.sendingApp === "Cash" ? "Cash" : null),
    status: payment.status,
    waivedMinor: payment.status === "APPROVED" ? payment.waivedMinor + waivedAlone : 0,
    overpaidMinor: isNewest ? settlementFor(db, statement).overpaidMinor : 0,
    remainingMinor: statement.status === "CANCELLED" ? 0 : statement.outstandingMinor,
  };
}

/** For a signed-in member: ownership is part of the query. */
export const getAcknowledgment = (db: Db, userId: string, paymentId: string) => read(db, paymentId, eq(statements.userId, userId));

/** For a private link: pass the statement id from `requireShareAccess`, never one from the request. */
export const getSharedAcknowledgment = (db: Db, statementId: string, paymentId: string) => read(db, paymentId, eq(statements.id, statementId));
