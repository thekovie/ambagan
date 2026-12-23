import { formatMinor } from "@/lib/money";
import { parseAllowedIds } from "./methods";
import { parsePaymentForm, type PaymentInput } from "./form";

/** What a payment form action hands back to the form. */
export interface PaymentFormState {
  errors?: Record<string, string>;
  error?: string;
  /** After an edit changed the ambag: what the form should now show, so the member can check and send again. */
  fresh?: { revision: number; amountMinor: number };
  /** Offer a link to the member's History: the payment may already be in. */
  showHistoryLink?: true;
  /** The id of a method that has been switched off: the form fetches the page again. */
  methodGone?: string;
}

const OTHER = "Other";

/** Plain-language messages for each way a payment report can be refused. */
export const PAYMENT_ERRORS = {
  NOT_FOUND: "We couldn't find that statement.",
  NOT_PAYABLE: "This statement isn't waiting for a payment any more. Open it to see where things stand.",
  BEING_EDITED: "The admin is updating this ambag. Wait a moment, then send again.",
  INVALID_DESTINATION: "That payment method isn't available. Pick another one.",
  DUPLICATE_REFERENCE:
    "That reference number has already been reported. Check the number on your receipt, or ask the admin if you think this is a mistake.",
  ALREADY_RECEIVED: "Your first report already arrived.",
} as const;

/** The refusal for a form opened before the admin changed the amount. */
export const changedState = (outstandingMinor: number, revision: number): PaymentFormState => ({
  error: `The amount just changed to ${formatMinor(outstandingMinor, "PHP")}. Check it and send again.`,
  fresh: { revision, amountMinor: outstandingMinor },
});

/** The message for a refused report. NOT_PAYABLE also fires for a statement just paid, so it says where to look. */
export function refusalMessage(error: keyof typeof PAYMENT_ERRORS, surface: "history" | "reload"): string {
  if (error === "ALREADY_RECEIVED") return `${PAYMENT_ERRORS[error]} ${surface === "history" ? "Check History." : "Reload this page."}`;
  if (error !== "NOT_PAYABLE") return PAYMENT_ERRORS[error];
  const hint = surface === "history" ? "If you just sent a payment, check History." : "If you just sent a payment, reload this page.";
  return `${PAYMENT_ERRORS.NOT_PAYABLE} ${hint}`;
}

/** The revision a form was opened at; absent or unreadable means no check. */
export function parseRevision(formData: FormData): number | null {
  const raw = formData.get("expectedRevision");
  if (raw === null || raw === "") return null;
  const revision = Number(raw);
  return Number.isInteger(revision) ? revision : null;
}

/**
 * Reads the payment report out of the form. Only the structured fields the person confirmed arrive here:
 * receipts are read in the browser and never uploaded, and raw OCR text is never sent.
 */
export function parsePaymentFormData(formData: FormData): { ok: true; value: PaymentInput } | { ok: false; state: PaymentFormState } {
  const choice = String(formData.get("sendingAppChoice") ?? "");
  const sendingApp = choice === OTHER ? String(formData.get("sendingAppOther") ?? "") : choice;

  const parsed = parsePaymentForm({
    submissionId: formData.get("submissionId") ?? undefined,
    statementId: formData.get("statementId"),
    destinationMethodId: formData.get("destinationMethodId"),
    sendingApp,
    amountPesos: formData.get("amountPesos"),
    transactionRef: formData.get("transactionRef"),
    transactionDate: formData.get("transactionDate"),
    notes: formData.get("notes") ?? "",
  });
  if (parsed.ok) {
    return { ok: true, value: { ...parsed.value, expectedRevision: parseRevision(formData) } };
  }

  // The "Other" text box is where a missing app name should be reported.
  const errors = { ...parsed.errors };
  if (choice === OTHER && errors.sendingApp) {
    errors.sendingAppOther = errors.sendingApp;
    delete errors.sendingApp; // one message, not two alerts
  }
  // A hidden field has nowhere to show its message.
  return { ok: false, state: { errors, ...(errors.submissionId ? { error: errors.submissionId } : {}) } };
}

/** The methods a form's picker had ticked (a JSON array in one field), or undefined when the form didn't send any. */
export const parseMethodIds = (formData: FormData): string[] | undefined => parseAllowedIds(String(formData.get("methods") ?? "")) ?? undefined;
