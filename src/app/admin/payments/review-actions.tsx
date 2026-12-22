"use client";

import { Check } from "lucide-react";
import { useActionState, useId, useState } from "react";
import { guardAction } from "@/lib/stale-action";
import { AmountOutcome, type Rest } from "@/components/amount-outcome";
import { ConfirmButton } from "@/components/confirm-button";
import { FormError } from "@/components/form-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { keepValues } from "@/lib/keep-values";
import { parsePesosToMinor } from "@/lib/money";
import { describeMismatch } from "@/lib/payment-mismatch";
import { toastOnSuccess } from "@/lib/toast";
import { approvePaymentAction, declinePaymentAction, type ReviewState } from "./actions";

interface ReviewActionsProps {
  paymentId: string;
  memberName: string;
  owedMinor: number;
  reportedMinor: number;
  currency: string;
}

/** Approve (after checking the receiving account) or decline with a reason. Both need a second press. */
export function ReviewActions({ paymentId, memberName, owedMinor, reportedMinor, currency }: ReviewActionsProps) {
  const [approve, approveAction] = useActionState<ReviewState, FormData>(toastOnSuccess(guardAction(approvePaymentAction), "Payment approved"), {});
  const [decline, declineAction] = useActionState<ReviewState, FormData>(toastOnSuccess(guardAction(declinePaymentAction), "Payment declined"), {});
  const reported = (reportedMinor / 100).toFixed(2);
  const [amount, setAmount] = useState(reported);
  const [rest, setRest] = useState<Rest>("");
  const uid = useId();

  const arrived = parsePesosToMinor(amount);
  const mismatch = arrived && arrived !== owedMinor ? describeMismatch(owedMinor, arrived, currency, rest) : null;
  const errorId = approve.error ? `${uid}-approve-error` : undefined;
  const outcome = (
    <AmountOutcome
      label="Amount that arrived"
      owedMinor={owedMinor}
      currency={currency}
      value={amount}
      onChange={setAmount}
      rest={rest}
      onRestChange={setRest}
      reasonName="adjustmentNote"
      errorId={errorId}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <form action={approveAction} onSubmit={keepValues(approveAction)} className="flex flex-col gap-3">
        <input type="hidden" name="paymentId" value={paymentId} />
        {reportedMinor === owedMinor ? (
          <details
            // Closing it means "as reported": a required field left inside would block Approve with nothing to see.
            onToggle={(e) => {
              if (e.currentTarget.open) return;
              setAmount(reported);
              setRest("");
            }}
          >
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">
              A different amount arrived?<span className="sr-only"> (from {memberName})</span>
            </summary>
            <div className="mt-2 max-w-md">{outcome}</div>
          </details>
        ) : (
          <div className="max-w-md">{outcome}</div>
        )}
        <FormError id={`${uid}-approve-error`} message={approve.error} />
        <div>
          <ConfirmButton
            variant="candy"
            className="h-auto min-h-11 whitespace-normal py-2 max-sm:w-full"
            aria-describedby={errorId}
            confirmLabel={
              <>
                {mismatch?.confirmLabel ?? "Sure? Mark paid"}
                <span className="sr-only"> for {memberName}</span>
              </>
            }
          >
            <Check data-icon="inline-start" />
            Money arrived: approve
            <span className="sr-only"> for {memberName}</span>
          </ConfirmButton>
        </div>
      </form>

      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4 marker:hidden">
          Couldn&apos;t find it? Decline<span className="sr-only"> payment from {memberName}</span>
        </summary>
        <form action={declineAction} className="mt-3 flex max-w-md flex-col gap-3 rounded-xl bg-secondary p-4">
          <input type="hidden" name="paymentId" value={paymentId} />
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${uid}-reason`}>Reason (the member sees this)</Label>
            <Input
              id={`${uid}-reason`}
              name="reason"
              required
              minLength={3}
              maxLength={300}
              autoComplete="off"
              placeholder="e.g. I can't see this transfer in my GCash"
              aria-invalid={decline.error ? true : undefined}
              aria-describedby={decline.error ? `${uid}-reason-error` : undefined}
            />
          </div>
          {decline.error ? (
            <p id={`${uid}-reason-error`} role="alert" className="text-sm font-semibold text-destructive">
              {decline.error}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Their report stays on record. They can send corrected details, and the reference becomes usable again.
          </p>
          <div>
            <ConfirmButton variant="destructive" size="sm" confirmLabel="Sure? Decline">
              Decline payment
            </ConfirmButton>
          </div>
        </form>
      </details>
    </div>
  );
}
