import { eq } from "drizzle-orm";
import { parseDateKey, toDateKey, toLocalInputValue } from "@/lib/dates";
import { cleanDisplayName, cleanFreeText } from "@/lib/names";
import { normalizeReference } from "@/lib/reference";
import { recordAudit } from "@/server/audit";
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from "@/server/billing/statements";
import { isActiveAdmin } from "@/server/bills/create";
import { editStatusFor } from "@/server/bills/edit-lock";
import { manilaDateKey } from "@/server/billing/period";
import type { Db } from "@/server/db/client";
import { payments, statements } from "@/server/db/schema";
import { notifyPaymentDecided } from "@/server/email/notify";
import { MAX_AMOUNT_MINOR } from "./form";
import { listMethodsForStatement, listPaymentMethods } from "./methods";
import { hasMoney } from "./received";
import { resettle } from "./settle";
import { referenceInUse, type Payment } from "./submit";

const asDb = (tx: unknown) => tx as Db;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REFERENCE_LENGTH = 64;
const MAX_PAYER_LENGTH = 80;
const MAX_NOTES_LENGTH = 300;

type GuardError = "FORBIDDEN" | "INVALID_ID" | "ID_CONFLICT" | "NOT_FOUND" | "NOT_OPEN" | "REPORT_WAITING" | "BEING_EDITED" | "BALANCE_CHANGED";
type ReasonError = "REASON_REQUIRED" | "REASON_TOO_LONG";

export type RecordPaymentError =
  | GuardError
  | ReasonError
  | "INVALID_AMOUNT"
  | "REST_REQUIRED"
  | "INVALID_METHOD"
  | "INVALID_DATE"
  | "DATE_IN_FUTURE"
  | "INVALID_REFERENCE"
  | "DUPLICATE_REFERENCE"
  | "PAYER_TOO_LONG"
  | "NOTES_TOO_LONG";

export type WaiveRestError = GuardError | ReasonError | "NOTHING_RECEIVED";

export type RecordResult<E> =
  /** `changed` is false when this same request was already saved. */
  { ok: true; changed: boolean; payment: Payment; outstandingMinor: number } | { ok: false; error: E };

interface AdminEntry {
  adminId: string;
  /** Made by the form, so sending it twice records it once. A new one is needed after every success. */
  id: string;
  statementId: string;
  /** The balance the form showed. */
  expectedOutstandingMinor: number;
  now?: Date;
}

export interface RecordPaymentInput extends AdminEntry {
  amountMinor: number;
  /** Needed when the amount is less than what is owed. */
  rest?: "OWED" | "WAIVE";
  /** Why the rest is waived, or more was accepted. */
  reason?: string;
  /** "" = not specified, "CASH", or a payment method id. */
  method?: string;
  /** "YYYY-MM-DD" (Manila), or "" when not known. */
  date?: string;
  transactionRef?: string;
  payerName?: string;
  notes?: string;
}

export interface WaiveRestInput extends AdminEntry {
  reason: string;
}

const balanceOf = (t: Db, statementId: string): number =>
  t.select({ n: statements.outstandingMinor }).from(statements).where(eq(statements.id, statementId)).get()!.n;

/** Admin check, then the replayed id (before anything a first success would have changed). */
function replayed(t: Db, input: AdminEntry, same: (row: Payment) => boolean): RecordResult<GuardError> | null {
  if (!isActiveAdmin(t, input.adminId)) return { ok: false, error: "FORBIDDEN" };
  if (!UUID.test(input.id)) return { ok: false, error: "INVALID_ID" };
  const existing = t.select().from(payments).where(eq(payments.id, input.id)).get();
  if (!existing) return null;
  if (existing.statementId !== input.statementId || existing.status !== "APPROVED" || existing.source !== "ADMIN" || !same(existing)) {
    return { ok: false, error: "ID_CONFLICT" };
  }
  return { ok: true, changed: false, payment: existing, outstandingMinor: balanceOf(t, existing.statementId) };
}

/** The statement an admin can still record money or a waiver against, as the form saw it. */
function openStatement(t: Db, input: AdminEntry, now: Date) {
  const statement = t.select().from(statements).where(eq(statements.id, input.statementId)).get();
  if (!statement) return { ok: false, error: "NOT_FOUND" } as const;
  if (statement.status === "UNDER_VERIFICATION") return { ok: false, error: "REPORT_WAITING" } as const;
  if (statement.status !== "UNPAID" && statement.status !== "OVERDUE") return { ok: false, error: "NOT_OPEN" } as const;
  if (editStatusFor(t, statement, now).locked) return { ok: false, error: "BEING_EDITED" } as const;
  if (statement.outstandingMinor !== input.expectedOutstandingMinor) return { ok: false, error: "BALANCE_CHANGED" } as const;
  return { ok: true, statement } as const;
}

const reasonError = (reason: string): ReasonError | null =>
  reason.length < MIN_REASON_LENGTH ? "REASON_REQUIRED" : reason.length > MAX_REASON_LENGTH ? "REASON_TOO_LONG" : null;

/** The Manila day the admin picked, stored at its midnight: there is no time of day to show. */
function parseDay(date: string, now: Date): { ok: true; value: Date | null } | { ok: false; error: "INVALID_DATE" | "DATE_IN_FUTURE" } {
  if (!date) return { ok: true, value: null };
  const local = parseDateKey(date);
  if (!local || toDateKey(local) !== date) return { ok: false, error: "INVALID_DATE" };
  const value = new Date(`${date}T00:00:00+08:00`);
  if (Number.isNaN(value.getTime()) || !toLocalInputValue(value).startsWith(date)) return { ok: false, error: "INVALID_DATE" };
  if (date > manilaDateKey(now)) return { ok: false, error: "DATE_IN_FUTURE" };
  return { ok: true, value };
}

/** Saves an admin's row, recomputes the balance and writes the audit entry, all in the caller's transaction. */
function saveAdminRow(t: Db, values: typeof payments.$inferInsert, action: "payment.recorded" | "payment.waived", now: Date) {
  const payment = t
    .insert(payments)
    .values({ ...values, source: "ADMIN", status: "APPROVED", submittedAt: now, reviewedAt: now })
    .returning()
    .get();
  const statement = resettle(t, payment.statementId, now);
  recordAudit(t, {
    actorId: payment.reviewedBy,
    action,
    entityType: "payment",
    entityId: payment.id,
    metadata: {
      statementId: statement.id,
      reference: statement.reference,
      amountMinor: payment.amountMinor,
      waivedMinor: payment.waivedMinor,
      reason: payment.adjustmentNote,
      outstandingMinor: statement.outstandingMinor,
    },
  });
  return { payment, statement };
}

/**
 * The admin records money they received without waiting for the person to report it (cash, or a transfer they saw).
 * One immediate transaction. A report already waiting has to be decided first.
 */
export function recordPayment(db: Db, input: RecordPaymentInput): RecordResult<RecordPaymentError> {
  const now = input.now ?? new Date();
  const { amountMinor, expectedOutstandingMinor } = input;
  const short = amountMinor < expectedOutstandingMinor;

  return db.transaction((tx): RecordResult<RecordPaymentError> => {
    const t = asDb(tx);
    const waived = short && input.rest === "WAIVE";
    const before = replayed(t, input, (row) => row.amountMinor === amountMinor && row.waivedMinor > 0 === waived);
    if (before) return before;
    const open = openStatement(t, input, now);
    if (!open.ok) return open;
    const { statement } = open;

    if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > MAX_AMOUNT_MINOR) return { ok: false, error: "INVALID_AMOUNT" };
    if (short && input.rest !== "OWED" && input.rest !== "WAIVE") return { ok: false, error: "REST_REQUIRED" };
    const needsReason = waived || amountMinor > expectedOutstandingMinor;
    const reason = cleanFreeText(input.reason ?? "");
    if (needsReason) {
      const error = reasonError(reason);
      if (error) return { ok: false, error };
    }

    const method = input.method ?? "";
    let destinationMethodId: string | null = null;
    if (method && method !== "CASH") {
      const allowed = [...listMethodsForStatement(t, statement), ...listPaymentMethods(t, { activeOnly: true })];
      if (!allowed.some((m) => m.id === method)) return { ok: false, error: "INVALID_METHOD" };
      destinationMethodId = method;
    }

    const day = parseDay(input.date ?? "", now);
    if (!day.ok) return day;

    const transactionRef = (input.transactionRef ?? "").trim() || null;
    const transactionRefNorm = transactionRef ? normalizeReference(transactionRef) : null;
    if (transactionRef) {
      if (transactionRef.length > MAX_REFERENCE_LENGTH || !transactionRefNorm) return { ok: false, error: "INVALID_REFERENCE" };
      if (referenceInUse(t, transactionRefNorm!)) return { ok: false, error: "DUPLICATE_REFERENCE" };
    }
    const payerName = cleanDisplayName(input.payerName ?? "") || null;
    if (payerName && payerName.length > MAX_PAYER_LENGTH) return { ok: false, error: "PAYER_TOO_LONG" };
    const notes = cleanFreeText(input.notes ?? "") || null;
    if (notes && notes.length > MAX_NOTES_LENGTH) return { ok: false, error: "NOTES_TOO_LONG" };

    const saved = saveAdminRow(
      t,
      {
        id: input.id,
        statementId: statement.id,
        userId: statement.userId,
        destinationMethodId,
        sendingApp: method === "CASH" ? "Cash" : null,
        amountMinor,
        waivedMinor: waived ? expectedOutstandingMinor - amountMinor : 0,
        transactionRef,
        transactionRefNorm,
        transactionDate: day.value,
        payerName,
        notes,
        adjustmentNote: needsReason ? reason : null,
        reviewedBy: input.adminId,
      },
      "payment.recorded",
      now,
    );
    notifyPaymentDecided(t, { type: "PAYMENT_APPROVED", payment: saved.payment, statement: saved.statement, now });
    return { ok: true, changed: true, payment: saved.payment, outstandingMinor: saved.statement.outstandingMinor };
  }, { behavior: "immediate" });
}

/**
 * Forgives what is left of a statement someone has already paid into (to forgive a whole one, cancel it). A row with no
 * money, so undoing it undoes the waiver. No email.
 */
export function waiveRest(db: Db, input: WaiveRestInput): RecordResult<WaiveRestError> {
  const now = input.now ?? new Date();

  return db.transaction((tx): RecordResult<WaiveRestError> => {
    const t = asDb(tx);
    const before = replayed(t, input, (row) => row.amountMinor === 0 && row.waivedMinor === input.expectedOutstandingMinor);
    if (before) return before;
    const open = openStatement(t, input, now);
    if (!open.ok) return open;
    const { statement } = open;
    if (!hasMoney(t, statement.id)) return { ok: false, error: "NOTHING_RECEIVED" };
    const reason = cleanFreeText(input.reason);
    const error = reasonError(reason);
    if (error) return { ok: false, error };

    const saved = saveAdminRow(
      t,
      {
        id: input.id,
        statementId: statement.id,
        userId: statement.userId,
        amountMinor: 0,
        waivedMinor: statement.outstandingMinor,
        adjustmentNote: reason,
        reviewedBy: input.adminId,
      },
      "payment.waived",
      now,
    );
    return { ok: true, changed: true, payment: saved.payment, outstandingMinor: saved.statement.outstandingMinor };
  }, { behavior: "immediate" });
}
