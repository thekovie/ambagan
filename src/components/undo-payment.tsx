"use client";

import { reversePaymentAction } from "@/app/admin/payments/actions";
import { ReasonDisclosure } from "@/components/reason-disclosure";
import { formatMinor } from "@/lib/money";

interface UndoPaymentProps {
  paymentId: string;
  /** A row with no money, only a waived amount. */
  waiver: boolean;
  /** Who it was, and what they would owe once it is undone. */
  name: string;
  owedAfterMinor: number;
  currency: string;
  /** Says which row, for screen readers: several can be on one card. */
  which: string;
}

export function UndoPayment({ paymentId, waiver, name, owedAfterMinor, currency, which }: UndoPaymentProps) {
  const what = waiver ? "waiver" : "payment";
  const after = owedAfterMinor > 0 ? `${name} will owe ${formatMinor(owedAfterMinor, currency)} again.` : `${name} will still owe nothing.`;

  return (
    <ReasonDisclosure
      summary={
        <>
          Undo this {what}
          <span className="sr-only">: {which}</span>
        </>
      }
      action={reversePaymentAction}
      toast={waiver ? "Waiver undone" : "Payment undone"}
      fields={{ paymentId }}
      label="Why? (the member sees this)"
      maxLength={300}
      note={`It stays on record. ${after}`}
      button={`Undo ${what}`}
      confirmLabel={`Sure? Undo ${what}`}
    />
  );
}
