import { formatMinor } from "@/lib/money";

export type MismatchKind = "WAIVED_SHORTFALL" | "ACCEPTED_OVERPAYMENT";

export interface Mismatch {
  kind: MismatchKind;
  /** Absolute, in minor units. */
  differenceMinor: number;
  /** "₱50.00 short" / "₱20.00 over". */
  differenceLabel: string;
  /** How the amount differs, in plain words. */
  consequence: string;
  /** The armed button's text. */
  confirmLabel: string;
}

/** What approving a payment whose amount differs from what the statement owes would mean. Callers pass differing amounts. */
export function describeMismatch(expectedMinor: number, submittedMinor: number, currency: string, rest?: "OWED" | "WAIVE" | ""): Mismatch {
  const differenceMinor = Math.abs(expectedMinor - submittedMinor);
  const diff = formatMinor(differenceMinor, currency);
  if (submittedMinor < expectedMinor) {
    return {
      kind: "WAIVED_SHORTFALL",
      differenceMinor,
      differenceLabel: `${diff} short`,
      consequence: `${diff} less than they owe`,
      confirmLabel:
        rest === "WAIVE"
          ? `Sure? Waive ${diff} and mark paid`
          : rest === "OWED"
            ? `Sure? Record ${formatMinor(submittedMinor, currency)}, ${diff} still owed`
            : "Sure? Approve",
    };
  }
  return {
    kind: "ACCEPTED_OVERPAYMENT",
    differenceMinor,
    differenceLabel: `${diff} over`,
    consequence: `${diff} more than they owe. It's recorded as overpaid and isn't tracked as credit.`,
    confirmLabel: `Sure? Accept ${diff} extra and mark paid`,
  };
}
