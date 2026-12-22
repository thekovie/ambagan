"use client";

import { useEffect, useRef } from "react";
import { waiveRestAction } from "@/app/admin/payments/actions";
import { MarkPaid } from "@/components/mark-paid";
import { PaymentPill } from "@/components/payment-pill";
import { ReasonDisclosure } from "@/components/reason-disclosure";
import { UndoPayment } from "@/components/undo-payment";
import type { StatementStatus } from "@/lib/enums";
import { formatMinor } from "@/lib/money";
import { entryLine } from "@/lib/payment-entry";
import { owedWithout } from "@/lib/settlement";
import type { PaymentEntry } from "@/server/payments/received";

interface PaymentControlsProps {
  statementId: string;
  /** First name, for the copy. */
  name: string;
  status: StatementStatus;
  amountMinor: number;
  outstandingMinor: number;
  receivedMinor: number;
  currency: string;
  payments: PaymentEntry[];
  methods: { id: string; label: string }[];
  /** New ids for the next payment and the next waiver, made by the server on each render. */
  recordId: string;
  waiveId: string;
}

/** Admin only (entries carry the payer's name and notes): one statement's Mark as paid, Waive the rest and payments. */
export function PaymentControls({ statementId, name, status, amountMinor, outstandingMinor, receivedMinor, currency, payments, methods, recordId, waiveId }: PaymentControlsProps) {
  // Reports still waiting or declined are decided on the Verify page.
  const rows = payments.filter((p) => p.status === "APPROVED" || p.status === "REVERSED");
  const open = status === "UNPAID" || status === "OVERDUE";

  // A success can remove the very control that was used (Mark as paid on the last peso, Undo): keep focus on the card.
  const root = useRef<HTMLDivElement>(null);
  const version = `${status}:${rows.map((r) => `${r.id}${r.status}`).join()}`;
  const seen = useRef(version);
  // Only after a submit here: a background refresh must not pull focus to a card.
  const submitted = useRef(false);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    if (!submitted.current) return;
    submitted.current = false;
    if (!document.activeElement || document.activeElement === document.body) root.current?.focus();
  }, [version]);

  return (
    <div ref={root} onSubmitCapture={() => (submitted.current = true)} tabIndex={-1} role="group" aria-label={`Payments for ${name}`} className="flex flex-col gap-3 rounded-xl empty:hidden">
      {open ? (
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
          <MarkPaid paymentId={recordId} statementId={statementId} name={name} outstandingMinor={outstandingMinor} currency={currency} methods={methods} />
          {receivedMinor > 0 && outstandingMinor > 0 ? (
            <ReasonDisclosure
              summary={
                <>
                  Waive the rest<span className="sr-only"> for {name}</span>
                </>
              }
              action={waiveRestAction}
              toast="Rest waived"
              fields={{ id: waiveId, statementId, expectedOutstandingMinor: outstandingMinor }}
              label="Why waive the rest?"
              maxLength={200}
              note={`${name} will owe nothing. The waived amount isn't counted as received.`}
              button={`Waive ${formatMinor(outstandingMinor, currency)}`}
              confirmLabel={`Sure? Waive ${formatMinor(outstandingMinor, currency)}`}
            />
          ) : null}
        </div>
      ) : null}
      {rows.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-bold">Payments</p>
          <ul className="flex flex-col divide-y divide-border">
            {rows.map((row) => {
              const line = entryLine(row, currency);
              return (
                <li key={row.id} className="flex flex-col gap-1 py-2 text-sm break-words">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold tabular-nums">{line}</p>
                    {row.status === "REVERSED" ? <PaymentPill status="REVERSED" /> : null}
                  </div>
                  {row.payerName ? <p>Paid by {row.payerName}</p> : null}
                  {row.notes ? <p className="whitespace-pre-line text-muted-foreground">Note: {row.notes}</p> : null}
                  {row.status === "REVERSED" ? (
                    <p>Reason: {row.reversalReason}</p>
                  ) : (
                    <div className="flex">
                      <UndoPayment
                        paymentId={row.id}
                        waiver={row.kind === "waiver"}
                        name={name}
                        owedAfterMinor={owedWithout(amountMinor, payments, row.id)}
                        currency={currency}
                        which={line}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
