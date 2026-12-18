import { formatMinor } from "@/lib/money";

export type MismatchKind = "WAIVED_SHORTFALL" | "ACCEPTED_OVERPAYMENT";

export interface Mismatch {
  kind: MismatchKind;
  /** Absolute, in minor units. */
  differenceMinor: number;
  /** "₱50.00 short" / "₱20.00 over". */
  differenceLabel: string;
  /** What approving does, in plain words. */
  consequence: string;
  /** The armed button's text. */
  confirmLabel: string;
}

/** What approving a payment whose amount differs from what the statement owes would mean. Callers pass differing amounts. */
export function describeMismatch(expectedMinor: number, submittedMinor: number, currency: string): Mismatch {
  const differenceMinor = Math.abs(expectedMinor - submittedMinor);
  const diff = formatMinor(differenceMinor, currency);
  if (submittedMinor < expectedMinor) {
    return {
      kind: "WAIVED_SHORTFALL",
      differenceMinor,
      differenceLabel: `${diff} short`,
      consequence: `Approving waives the ${diff} shortfall and marks this statement fully settled. Nothing is carried over.`,
      confirmLabel: `Sure? Waive ${diff} and mark paid`,
    };
  }
  return {
    kind: "ACCEPTED_OVERPAYMENT",
    differenceMinor,
    differenceLabel: `${diff} over`,
    consequence: `Approving accepts ${diff} more than owed and marks this statement fully settled. The extra isn't tracked as credit.`,
    confirmLabel: `Sure? Accept ${diff} extra and mark paid`,
  };
}
