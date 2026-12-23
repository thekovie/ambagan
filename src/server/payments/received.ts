import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import type { PaymentSource, PaymentStatus } from "@/lib/enums";
import { settlementOf, type Settlement } from "@/lib/settlement";
import type { Db } from "@/server/db/client";
import { paymentMethods, payments, statements } from "@/server/db/schema";

/** One payment or waiver of a statement. Holds admin-only fields (payer, notes): never send it to a member or guest. */
export interface PaymentEntry {
  id: string;
  /** "waiver" = no money, only a waived amount. */
  kind: "payment" | "waiver";
  amountMinor: number;
  waivedMinor: number;
  /** The account it went to, or "Cash"; null when not specified. */
  method: string | null;
  /** When the money moved; null when not known. */
  date: Date | null;
  /** When it was reported or recorded. */
  recordedAt: Date;
  source: PaymentSource;
  status: PaymentStatus;
  reversalReason: string | null;
  reversedAt: Date | null;
  payerName: string | null;
  notes: string | null;
}

export interface PaymentSummary {
  /** Approved money. */
  receivedMinor: number;
  waivedMinor: number;
  /** What the report waiting for the admin says was sent. */
  pendingMinor: number;
  pendingPaymentId: string | null;
  /** Every row, oldest first. */
  payments: PaymentEntry[];
}

export const noPayments = (): PaymentSummary => ({ receivedMinor: 0, waivedMinor: 0, pendingMinor: 0, pendingPaymentId: null, payments: [] });

/** Payment sums and entries per statement, in one query. A statement with no payments is absent. */
export function paymentSummaries(db: Db, statementIds: string[]): Map<string, PaymentSummary> {
  const summaries = new Map<string, PaymentSummary>();
  if (statementIds.length === 0) return summaries;
  const rows = db
    .select({ payment: payments, label: paymentMethods.label })
    .from(payments)
    .leftJoin(paymentMethods, eq(paymentMethods.id, payments.destinationMethodId))
    .where(inArray(payments.statementId, statementIds))
    .orderBy(asc(payments.submittedAt), asc(payments.id))
    .all();

  for (const { payment: p, label } of rows) {
    const current = summaries.get(p.statementId) ?? noPayments();
    const approved = p.status === "APPROVED";
    const pending = p.status === "PENDING";
    const entry: PaymentEntry = {
      id: p.id,
      kind: p.amountMinor === 0 ? "waiver" : "payment",
      amountMinor: p.amountMinor,
      waivedMinor: p.waivedMinor,
      method: label ?? (p.sendingApp === "Cash" ? "Cash" : null),
      date: p.transactionDate,
      recordedAt: p.submittedAt,
      source: p.source,
      status: p.status,
      reversalReason: p.reversalReason,
      reversedAt: p.reversedAt,
      payerName: p.payerName,
      notes: p.notes,
    };
    summaries.set(p.statementId, {
      receivedMinor: current.receivedMinor + (approved ? p.amountMinor : 0),
      waivedMinor: current.waivedMinor + (approved ? p.waivedMinor : 0),
      pendingMinor: current.pendingMinor + (pending ? p.amountMinor : 0),
      pendingPaymentId: pending ? p.id : current.pendingPaymentId,
      payments: [...current.payments, entry],
    });
  }
  return summaries;
}

/** The same statements with what has been received on each, for showing "Partly paid". Safe for member and guest pages. */
export function withReceived<T extends { id: string }>(db: Db, rows: T[]): (T & { receivedMinor: number })[] {
  const summaries = paymentSummaries(db, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, receivedMinor: summaries.get(r.id)?.receivedMinor ?? 0 }));
}

/** The newest row of a statement, so a member or guest page can say it was declined or reversed. No admin-only fields. */
export function latestPaymentOf(db: Db, statementId: string) {
  return (
    db
      .select({
        id: payments.id,
        status: payments.status,
        amountMinor: payments.amountMinor,
        declineReason: payments.declineReason,
        reversalReason: payments.reversalReason,
        submittedAt: payments.submittedAt,
      })
      .from(payments)
      .where(eq(payments.statementId, statementId))
      .orderBy(desc(payments.submittedAt), desc(payments.id))
      .get() ?? null
  );
}

/** Approved payments with money, oldest first. Safe for member and guest pages: no payer name, no notes. */
export function approvedPayments(db: Db, statementId: string) {
  return (paymentSummaries(db, [statementId]).get(statementId)?.payments ?? [])
    .filter((p) => p.status === "APPROVED" && p.amountMinor > 0)
    .map(({ id, amountMinor, waivedMinor, method, date, recordedAt, source }) => ({ id, amountMinor, waivedMinor, method, date, recordedAt, source }));
}

/** True once money has arrived: the statement's amount can't change and it can't be cancelled until that is undone. */
export function hasMoney(db: Db, statementId: string): boolean {
  const row = db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.statementId, statementId), eq(payments.status, "APPROVED"), gt(payments.amountMinor, 0)))
    .get();
  return Boolean(row);
}

export function settlementFor(db: Db, statement: typeof statements.$inferSelect): Settlement {
  const summary = paymentSummaries(db, [statement.id]).get(statement.id) ?? noPayments();
  return settlementOf({ ...statement, receivedMinor: summary.receivedMinor, pendingMinor: summary.pendingMinor });
}
