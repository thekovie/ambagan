"use server";

import { revalidatePath } from "next/cache";
import { formatMinor, parsePesosToMinor } from "@/lib/money";
import { describeMismatch } from "@/lib/payment-mismatch";
import { requireAdmin } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { kickEmailQueue } from "@/server/email/worker";
import { recordPayment, waiveRest, type RecordPaymentError, type WaiveRestError } from "@/server/payments/record";
import { reversePayment, type ReversePaymentError } from "@/server/payments/reverse";
import { approvePayment, declinePayment } from "@/server/payments/verify";

export interface ReviewState {
  error?: string;
}
export type RecordPaymentState = ReviewState;
export type WaiveRestState = ReviewState;
export type ReversePaymentState = ReviewState;

const INVALID_AMOUNT = "Enter the amount that arrived, like 500 or 500.50.";

const ERRORS = {
  FORBIDDEN: "Only an active administrator can do that.",
  NOT_FOUND: "That payment no longer exists.",
  NOT_PENDING: "That payment was already decided or its statement changed. Refresh to see the latest.",
  REASON_REQUIRED: "Add a short reason. The member will see it.",
  REASON_TOO_LONG: "Keep the reason under 300 characters.",
  INVALID_AMOUNT,
  ADJUSTMENT_TOO_SHORT: "Write a short note saying why you're accepting a different amount.",
  ADJUSTMENT_TOO_LONG: "Keep the adjustment note under 200 characters.",
} as const;

const RECORD_ERRORS: Record<RecordPaymentError | WaiveRestError, string> = {
  FORBIDDEN: ERRORS.FORBIDDEN,
  INVALID_ID: "Something went wrong with this form. Refresh and try again.",
  ID_CONFLICT: "This form was already used. Refresh to see the latest.",
  NOT_FOUND: "That statement no longer exists.",
  NOT_OPEN: "Nothing is owed on that statement any more. Refresh to see the latest.",
  REPORT_WAITING: "A payment report is waiting on this statement. Approve or decline it first.",
  BEING_EDITED: "This ambag is being edited right now. Finish or close the edit, then try again.",
  BALANCE_CHANGED: "What they owe has changed. Refresh to see the latest.",
  INVALID_AMOUNT,
  REST_REQUIRED: "That's less than they owe. Choose whether the rest is still owed or waived.",
  REASON_REQUIRED: "Add a short reason so there's a record of why.",
  REASON_TOO_LONG: "Keep the reason under 200 characters.",
  INVALID_METHOD: "Pick how it was paid from the list, or leave it as not specified.",
  INVALID_DATE: "Pick a valid date, or leave it empty.",
  DATE_IN_FUTURE: "The payment date can't be in the future.",
  INVALID_REFERENCE: "Use a reference of up to 64 characters with at least one letter or number, or leave it empty.",
  DUPLICATE_REFERENCE: "That reference number is already on another payment.",
  PAYER_TOO_LONG: "Keep the payer's name under 80 characters.",
  NOTES_TOO_LONG: "Keep the notes under 300 characters.",
  NOTHING_RECEIVED: "Nothing has been received on this statement yet. Cancel it instead.",
};

const REVERSE_ERRORS: Record<ReversePaymentError, string> = {
  FORBIDDEN: ERRORS.FORBIDDEN,
  NOT_FOUND: ERRORS.NOT_FOUND,
  NOT_APPROVED: "Only an approved payment can be undone. Refresh to see the latest.",
  REASON_REQUIRED: "Add a short reason. The member will see it.",
  REASON_TOO_LONG: ERRORS.REASON_TOO_LONG,
  BEING_EDITED: RECORD_ERRORS.BEING_EDITED,
  REPORT_WAITING: RECORD_ERRORS.REPORT_WAITING,
  WAIVER_STANDS: "Undo the waiver first.",
};

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "");

const restOf = (formData: FormData) => {
  const rest = text(formData, "rest");
  return rest === "OWED" || rest === "WAIVE" ? rest : undefined;
};

/** Pesos from a form field as centavos; NaN (which every domain check refuses) when it isn't an amount. */
const pesos = (formData: FormData, name: string) => parsePesosToMinor(text(formData, name)) ?? Number.NaN;

function refresh() {
  kickEmailQueue();
  // Balances show on member, guest and admin pages alike, and the dock carries the "waiting for you" count.
  revalidatePath("/", "layout");
}

/** Confirms the money arrived. Re-authorises as an admin on every call. */
export async function approvePaymentAction(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const admin = await requireAdmin();
  // Absent means "as they reported it".
  const receivedMinor = text(formData, "amount").trim() ? pesos(formData, "amount") : undefined;
  const result = approvePayment(getDb(), {
    paymentId: text(formData, "paymentId"),
    adminId: admin.id,
    receivedMinor,
    rest: restOf(formData),
    adjustmentNote: text(formData, "adjustmentNote"),
  });
  if (!result.ok) {
    if (result.error === "AMOUNT_MISMATCH") {
      const { expectedMinor, submittedMinor, currency } = result;
      if (submittedMinor < expectedMinor) {
        return { error: `${formatMinor(submittedMinor, currency)} is less than they owe. Choose whether the rest is still owed or waived.` };
      }
      return { error: `${describeMismatch(expectedMinor, submittedMinor, currency).consequence} Add a note saying why to accept it.` };
    }
    return { error: ERRORS[result.error] };
  }
  refresh();
  return {};
}

/** Rejects a report with a reason the member will see; the member can then report again. */
export async function declinePaymentAction(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const admin = await requireAdmin();
  const result = declinePayment(getDb(), {
    paymentId: String(formData.get("paymentId") ?? ""),
    adminId: admin.id,
    reason: String(formData.get("reason") ?? ""),
  });
  if (!result.ok) return { error: ERRORS[result.error] };
  refresh();
  return {};
}

/** Money the admin received without a report: cash, or a transfer they saw arrive. */
export async function recordPaymentAction(_prev: RecordPaymentState, formData: FormData): Promise<RecordPaymentState> {
  const admin = await requireAdmin();
  const result = recordPayment(getDb(), {
    adminId: admin.id,
    id: text(formData, "id"),
    statementId: text(formData, "statementId"),
    expectedOutstandingMinor: Number(text(formData, "expectedOutstandingMinor")),
    amountMinor: pesos(formData, "amount"),
    rest: restOf(formData),
    reason: text(formData, "reason"),
    method: text(formData, "method"),
    date: text(formData, "date"),
    transactionRef: text(formData, "transactionRef"),
    payerName: text(formData, "payerName"),
    notes: text(formData, "notes"),
  });
  if (!result.ok) return { error: RECORD_ERRORS[result.error] };
  refresh();
  return {};
}

export async function waiveRestAction(_prev: WaiveRestState, formData: FormData): Promise<WaiveRestState> {
  const admin = await requireAdmin();
  const result = waiveRest(getDb(), {
    adminId: admin.id,
    id: text(formData, "id"),
    statementId: text(formData, "statementId"),
    expectedOutstandingMinor: Number(text(formData, "expectedOutstandingMinor")),
    reason: text(formData, "reason"),
  });
  if (!result.ok) return { error: RECORD_ERRORS[result.error] };
  refresh();
  return {};
}

/** Undoes a payment or waiver recorded by mistake. The reason is emailed to the person. */
export async function reversePaymentAction(_prev: ReversePaymentState, formData: FormData): Promise<ReversePaymentState> {
  const admin = await requireAdmin();
  const result = reversePayment(getDb(), { paymentId: text(formData, "paymentId"), adminId: admin.id, reason: text(formData, "reason") });
  if (!result.ok) return { error: REVERSE_ERRORS[result.error] };
  refresh();
  return {};
}
