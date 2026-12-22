import { desc, eq } from "drizzle-orm";
import type { PaymentSource, PaymentStatus } from "@/lib/enums";
import type { Db } from "@/server/db/client";
import { paymentMethods, payments, statements } from "@/server/db/schema";

export interface PaymentHistoryRow {
  id: string;
  status: PaymentStatus;
  amountMinor: number;
  currency: string;
  transactionRef: string | null;
  transactionDate: Date | null;
  sendingApp: string | null;
  destinationLabel: string | null;
  source: PaymentSource;
  waivedMinor: number;
  reversedAt: Date | null;
  reversalReason: string | null;
  submittedAt: Date;
  reviewedAt: Date | null;
  declineReason: string | null;
  statementId: string;
  statementReference: string;
  /** "YYYY-MM" of the statement this payment was for. */
  period: string;
  subscriptionName: string;
  /** Set when the statement is a share of an ambag bill. */
  billId: string | null;
}

/**
 * A member's own payments and reports, newest first. Declined and reversed ones are kept: nothing is ever overwritten.
 * Never select the payer's name or admin notes here.
 */
export function listPaymentsForUser(db: Db, userId: string): PaymentHistoryRow[] {
  return db
    .select({
      id: payments.id,
      status: payments.status,
      amountMinor: payments.amountMinor,
      currency: statements.currency,
      transactionRef: payments.transactionRef,
      transactionDate: payments.transactionDate,
      sendingApp: payments.sendingApp,
      destinationLabel: paymentMethods.label,
      submittedAt: payments.submittedAt,
      reviewedAt: payments.reviewedAt,
      declineReason: payments.declineReason,
      source: payments.source,
      waivedMinor: payments.waivedMinor,
      reversedAt: payments.reversedAt,
      reversalReason: payments.reversalReason,
      statementId: statements.id,
      statementReference: statements.reference,
      period: statements.period,
      subscriptionName: statements.subscriptionName,
      billId: statements.billId,
    })
    .from(payments)
    .innerJoin(statements, eq(statements.id, payments.statementId))
    .leftJoin(paymentMethods, eq(paymentMethods.id, payments.destinationMethodId))
    .where(eq(payments.userId, userId))
    .orderBy(desc(payments.submittedAt))
    .all();
}
