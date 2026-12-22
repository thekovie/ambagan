import { and, eq, ne } from "drizzle-orm";
import { cleanFreeText } from "@/lib/names";
import { recordAudit } from "@/server/audit";
import { isActiveAdmin } from "@/server/bills/create";
import { editStatusFor } from "@/server/bills/edit-lock";
import type { Db } from "@/server/db/client";
import { payments, statements } from "@/server/db/schema";
import { notifyPaymentDecided } from "@/server/email/notify";
import { resettle } from "./settle";
import type { Payment } from "./submit";

const asDb = (tx: unknown) => tx as Db;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 300;

export type ReversePaymentError =
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "NOT_APPROVED"
  | "REASON_REQUIRED"
  | "REASON_TOO_LONG"
  | "BEING_EDITED"
  | "REPORT_WAITING"
  | "WAIVER_STANDS";

export type ReversePaymentResult =
  | { ok: true; changed: boolean; payment: Payment; outstandingMinor: number }
  | { ok: false; error: ReversePaymentError };

/** A waiver only makes sense beside money: the last payment can't be undone from under a separate waiver. */
function waiverWouldStandAlone(t: Db, payment: Payment): boolean {
  if (payment.amountMinor === 0) return false;
  const others = t
    .select({ amountMinor: payments.amountMinor })
    .from(payments)
    .where(and(eq(payments.statementId, payment.statementId), eq(payments.status, "APPROVED"), ne(payments.id, payment.id)))
    .all();
  return others.length > 0 && others.every((row) => row.amountMinor === 0);
}

/**
 * Undoes an approved payment or waiver recorded by mistake. The row is kept, marked REVERSED with who, when and why;
 * the balance is recomputed, its reference is free again and the person is told. Repeating it is harmless.
 */
export function reversePayment(db: Db, args: { paymentId: string; adminId: string; reason: string; now?: Date }): ReversePaymentResult {
  const now = args.now ?? new Date();
  const reason = cleanFreeText(args.reason);

  return db.transaction((tx): ReversePaymentResult => {
    const t = asDb(tx);
    if (!isActiveAdmin(t, args.adminId)) return { ok: false, error: "FORBIDDEN" };
    const payment = ID.test(args.paymentId) ? t.select().from(payments).where(eq(payments.id, args.paymentId)).get() : undefined;
    if (!payment) return { ok: false, error: "NOT_FOUND" };
    const statement = t.select().from(statements).where(eq(statements.id, payment.statementId)).get()!;
    if (payment.status === "REVERSED") return { ok: true, changed: false, payment, outstandingMinor: statement.outstandingMinor };
    if (payment.status !== "APPROVED") return { ok: false, error: "NOT_APPROVED" };
    if (reason.length < MIN_REASON_LENGTH) return { ok: false, error: "REASON_REQUIRED" };
    if (reason.length > MAX_REASON_LENGTH) return { ok: false, error: "REASON_TOO_LONG" };

    if (editStatusFor(t, statement, now).locked) return { ok: false, error: "BEING_EDITED" };
    const waiting = t
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.statementId, statement.id), eq(payments.status, "PENDING")))
      .get();
    if (waiting) return { ok: false, error: "REPORT_WAITING" };
    if (waiverWouldStandAlone(t, payment)) return { ok: false, error: "WAIVER_STANDS" };

    const reversed = t
      .update(payments)
      .set({ status: "REVERSED", reversedAt: now, reversedBy: args.adminId, reversalReason: reason })
      .where(eq(payments.id, payment.id))
      .returning()
      .get();
    const settled = resettle(t, statement.id, now);
    recordAudit(t, {
      actorId: args.adminId,
      action: "payment.reversed",
      entityType: "payment",
      entityId: payment.id,
      metadata: {
        statementId: statement.id,
        reference: statement.reference,
        amountMinor: payment.amountMinor,
        waivedMinor: payment.waivedMinor,
        reason,
        outstandingMinor: settled.outstandingMinor,
      },
    });
    notifyPaymentDecided(t, { type: "PAYMENT_REVERSED", payment: reversed, statement: settled, reason, now });
    return { ok: true, changed: true, payment: reversed, outstandingMinor: settled.outstandingMinor };
  }, { behavior: "immediate" });
}
