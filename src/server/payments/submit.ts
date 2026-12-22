import { and, eq, notInArray } from "drizzle-orm";
import { recordAudit } from "@/server/audit";
import { notifyDuplicateAttempt, notifyPaymentSubmitted } from "@/server/email/notify";
import type { Db } from "@/server/db/client";
import { bills, payments, statements } from "@/server/db/schema";
import { normalizeReference, type PaymentInput } from "./form";
import { listMethodsForStatement } from "./methods";

export type Payment = typeof payments.$inferSelect;

export type SubmitResult =
  | {
      ok: true;
      payment: Payment;
      /** False when the member reported a different amount than is outstanding. */
      amountMatches: boolean;
    }
  | { ok: false; error: "NOT_FOUND" | "NOT_PAYABLE" | "BEING_EDITED" | "INVALID_DESTINATION" | "DUPLICATE_REFERENCE" }
  /** The ambag was edited since the form opened: `outstandingMinor` and `revision` are what it is now. */
  | { ok: false; error: "STATEMENT_CHANGED"; outstandingMinor: number; revision: number };

const asDb = (tx: unknown) => tx as Db;

/** The payment holding a reference, if any: declined and reversed payments have released theirs. */
export function referenceInUse(db: Db, transactionRefNorm: string): Payment | undefined {
  return db
    .select()
    .from(payments)
    .where(and(eq(payments.transactionRefNorm, transactionRefNorm), notInArray(payments.status, ["DECLINED", "REVERSED"])))
    .get();
}

/**
 * A member reports a payment they made outside the app. This only records the claim: nothing is
 * marked paid until an administrator verifies it against the receiving account.
 *
 * One immediate transaction covers the checks and the writes, and the database's partial unique
 * indexes back the rules up (one pending payment per statement, a reference only in use once).
 */
export function submitPayment(db: Db, args: { userId: string; input: PaymentInput; now?: Date }): SubmitResult {
  const { userId, input } = args;
  const now = args.now ?? new Date();

  return db.transaction((tx): SubmitResult => {
    const t = asDb(tx);
    // Ownership is part of the query: someone else's statement is simply "not found".
    const statement = t
      .select()
      .from(statements)
      .where(and(eq(statements.id, input.statementId), eq(statements.userId, userId)))
      .get();
    if (!statement) return { ok: false, error: "NOT_FOUND" };
    if (statement.status !== "UNPAID" && statement.status !== "OVERDUE") return { ok: false, error: "NOT_PAYABLE" };

    // An ambag being edited right now, or edited since this form opened, can't take a payment for the old amount.
    const bill = statement.billId ? t.select().from(bills).where(eq(bills.id, statement.billId)).get() : undefined;
    if (bill?.editingUntil && bill.editingUntil > now) return { ok: false, error: "BEING_EDITED" };
    if (bill && input.expectedRevision != null && input.expectedRevision !== bill.revision) {
      return { ok: false, error: "STATEMENT_CHANGED", outstandingMinor: statement.outstandingMinor, revision: bill.revision };
    }

    const destination = listMethodsForStatement(t, statement).find((m) => m.id === input.destinationMethodId);
    if (!destination) return { ok: false, error: "INVALID_DESTINATION" };

    const transactionRefNorm = normalizeReference(input.transactionRef);
    const inUse = referenceInUse(t, transactionRefNorm);
    if (inUse) {
      // First reporter wins, so a member reporting someone else's receipt would otherwise look like its owner. Tell the
      // admins (once per pair) and keep a record. Written here, not rolled back: the refusal below commits it.
      if (inUse.userId !== userId) {
        recordAudit(t, {
          actorId: userId,
          action: "payment.duplicate_reference_blocked",
          entityType: "payment",
          entityId: inUse.id,
          metadata: { statementId: statement.id, existingPaymentId: inUse.id },
        });
        notifyDuplicateAttempt(t, { existing: inUse, attemptedBy: userId, statement, transactionRef: input.transactionRef, now });
      }
      return { ok: false, error: "DUPLICATE_REFERENCE" };
    }

    const payment = t
      .insert(payments)
      .values({
        statementId: statement.id,
        userId,
        destinationMethodId: destination.id,
        sendingApp: input.sendingApp,
        amountMinor: input.amountMinor,
        transactionRef: input.transactionRef,
        transactionRefNorm,
        transactionDate: input.transactionDate,
        notes: input.notes,
        submittedAt: now,
      })
      .returning()
      .get();

    // The balance is untouched: it only drops when the admin approves.
    t.update(statements).set({ status: "UNDER_VERIFICATION" }).where(eq(statements.id, statement.id)).run();
    recordAudit(t, {
      actorId: userId,
      action: "payment.submitted",
      entityType: "payment",
      entityId: payment.id,
      metadata: { statementId: statement.id, reference: statement.reference, amountMinor: input.amountMinor },
    });
    // Written in this transaction: if it rolls back there is no email, and an SMTP outage can never undo a payment report.
    notifyPaymentSubmitted(t, { payment, statement, destinationLabel: destination.label, now });
    return { ok: true, payment, amountMatches: input.amountMinor === statement.outstandingMinor };
  }, { behavior: "immediate" });
}
