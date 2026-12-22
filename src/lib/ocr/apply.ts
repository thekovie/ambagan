import { toLocalInputValue } from "@/lib/dates";
import type { Confidence, ParsedReceipt } from "./parse";

/** The payment form's fields, as the strings the inputs hold. */
export interface PaymentFields {
  destination: string;
  app: string;
  appOther: string;
  amount: string;
  reference: string;
  date: string;
  notes: string;
}

export type DetectedField = "amount" | "reference" | "date" | "app";

// Only values we're reasonably sure of go into the form. Low confidence stays out: a wrong
// pre-filled number is worse than an empty box.
const USABLE: Confidence[] = ["high", "medium"];
const usable = (confidence: Confidence) => USABLE.includes(confidence);

const NOTHING: ReadonlySet<string> = new Set();

/** Which fields a receipt can fill in: read with confidence, and not typed or edited by the person. */
export function detectedFields(parsed: ParsedReceipt, knownApps: string[], touched: ReadonlySet<string> = NOTHING): DetectedField[] {
  const found = valuesIn(parsed, knownApps);
  return found.filter((f) => f.sure && !touched.has(f.field)).map((f) => f.field);
}

/** Everything the receipt says, as the strings the inputs hold. */
function valuesIn(parsed: ParsedReceipt, knownApps: string[]): { field: DetectedField; value: string; sure: boolean }[] {
  const found: { field: DetectedField; value: string; sure: boolean }[] = [];
  const { amountMinor, reference, transactionDate, sendingApp } = parsed;
  if (amountMinor.value !== null) found.push({ field: "amount", value: (amountMinor.value / 100).toFixed(2), sure: usable(amountMinor.confidence) });
  if (reference.value !== null) found.push({ field: "reference", value: reference.value, sure: usable(reference.confidence) });
  if (transactionDate.value !== null) {
    found.push({ field: "date", value: toLocalInputValue(transactionDate.value), sure: usable(transactionDate.confidence) });
  }
  if (sendingApp && knownApps.includes(sendingApp)) found.push({ field: "app", value: sendingApp, sure: true });
  return found;
}

/** Before another receipt is applied: what the last one filled goes back to how the form started, so two receipts never mix. */
export function clearScanned(
  fields: PaymentFields,
  detected: DetectedField[],
  touched: ReadonlySet<string>,
  initial: PaymentFields,
): PaymentFields {
  const stale = detected.filter((field) => !touched.has(field));
  return { ...fields, ...Object.fromEntries(stale.map((field) => [field, initial[field]])) };
}

/**
 * Pre-fills the form from a parsed receipt. It never touches the destination account (the member chooses where they
 * paid), the note, any field it could not read, or one the person typed. What it reads but doesn't fill comes back in
 * `offers`, to be taken with a button.
 */
export function applyReceipt(
  fields: PaymentFields,
  parsed: ParsedReceipt,
  knownApps: string[],
  touched: ReadonlySet<string> = NOTHING,
): { fields: PaymentFields; detected: DetectedField[]; offers: Partial<Record<DetectedField, string>> } {
  const detected = detectedFields(parsed, knownApps, touched);
  const next = { ...fields };
  const offers: Partial<Record<DetectedField, string>> = {};
  for (const { field, value, sure } of valuesIn(parsed, knownApps)) {
    if (detected.includes(field)) next[field] = value;
    // An unsure amount or date may be from a shop receipt: only a labelled reference is worth asking about.
    else if (sure || field === "reference") offers[field] = value;
  }
  return { fields: next, detected, offers };
}
