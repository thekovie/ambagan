"use client";

import { Check, ChevronDown } from "lucide-react";
import { useActionState, useId, useState } from "react";
import { recordPaymentAction, type RecordPaymentState } from "@/app/admin/payments/actions";
import { AmountOutcome, type Rest } from "@/components/amount-outcome";
import { DateField } from "@/components/date-field";
import { FormError } from "@/components/form-error";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { keepValues } from "@/lib/keep-values";
import { formatMinor, parsePesosToMinor } from "@/lib/money";
import { guardAction } from "@/lib/stale-action";
import { toastOnSuccess } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { manilaDateKey } from "@/server/billing/period";

interface MarkPaidProps {
  /** Made by the server on each render: a repeat of the same submit is recorded once, the next payment gets a new one. */
  paymentId: string;
  statementId: string;
  name: string;
  outstandingMinor: number;
  currency: string;
  methods: { id: string; label: string }[];
}

/** Records money the admin received without a report. The amount is on the button, which is the confirmation. */
export function MarkPaid(props: MarkPaidProps) {
  return (
    <details className="group min-w-0 open:w-full">
      <summary className={cn(buttonVariants({ variant: "outline" }), "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
        Mark as paid<span className="sr-only"> for {props.name}</span>
        <ChevronDown className="transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {/* A new balance means a payment went in: start the form again, with the panel still open. */}
      <MarkPaidForm key={props.outstandingMinor} {...props} />
    </details>
  );
}

function MarkPaidForm({ paymentId, statementId, name, outstandingMinor, currency, methods }: MarkPaidProps) {
  const uid = useId();
  // null follows what is owed.
  const [typed, setTyped] = useState<string | null>(null);
  const [rest, setRest] = useState<Rest>("");
  const [when, setWhen] = useState<"" | "today" | "pick">("");
  const [date, setDate] = useState("");
  const [state, action, pending] = useActionState<RecordPaymentState, FormData>(toastOnSuccess(guardAction(recordPaymentAction), "Payment recorded"), {});
  const amount = typed ?? (outstandingMinor / 100).toFixed(2);
  const minor = parsePesosToMinor(amount);
  const errorId = state.error ? `${uid}-error` : undefined;

  return (
    <form
      action={action}
      onSubmit={keepValues(
        (formData) => {
          if (!pending) action(formData);
        },
        // "Today" is the Manila day at the moment of sending.
        (formData) => formData.set("date", when === "today" ? manilaDateKey(new Date()) : when === "pick" ? date : ""),
      )}
      className="mt-3 flex max-w-md flex-col gap-3 rounded-xl bg-secondary p-4"
    >
      <input type="hidden" name="id" value={paymentId} />
      <input type="hidden" name="statementId" value={statementId} />
      <input type="hidden" name="expectedOutstandingMinor" value={outstandingMinor} />
      <AmountOutcome
        label="Amount received"
        owedMinor={outstandingMinor}
        currency={currency}
        value={amount}
        onChange={setTyped}
        rest={rest}
        onRestChange={setRest}
        reasonName="reason"
        errorId={errorId}
      />
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Add details (optional)</summary>
        <div className="mt-2 flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${uid}-method`}>How</Label>
            <NativeSelect id={`${uid}-method`} name="method" defaultValue="">
              <option value="">Not specified</option>
              <option value="CASH">Cash</option>
              {methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${uid}-when`}>When</Label>
            <NativeSelect
              id={`${uid}-when`}
              value={when}
              onChange={(e) => {
                const next = e.target.value as typeof when;
                setWhen(next);
                // Never leave "Pick a date" empty: it would be saved as not known.
                if (next === "pick" && !date) setDate(manilaDateKey(new Date()));
              }}
            >
              <option value="">Not sure</option>
              <option value="today">Today</option>
              <option value="pick">Pick a date</option>
            </NativeSelect>
          </div>
          {when === "pick" ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${uid}-date`}>Date paid</Label>
              <DateField id={`${uid}-date`} value={date} onChange={setDate} max={manilaDateKey(new Date())} />
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${uid}-ref`}>Reference number</Label>
            <Input id={`${uid}-ref`} name="transactionRef" maxLength={64} autoComplete="off" autoCapitalize="characters" autoCorrect="off" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${uid}-payer`}>Paid by someone else</Label>
            <Input id={`${uid}-payer`} name="payerName" maxLength={80} autoComplete="off" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${uid}-notes`}>Note (only admins see it)</Label>
            <Input id={`${uid}-notes`} name="notes" maxLength={300} autoComplete="off" />
          </div>
        </div>
      </details>
      <FormError id={`${uid}-error`} message={state.error} />
      <div>
        <Button type="submit" aria-disabled={pending || undefined} aria-describedby={errorId} className="h-auto min-h-11 whitespace-normal py-2 max-sm:w-full">
          <Check data-icon="inline-start" />
          I received {minor ? formatMinor(minor, currency) : "it"}
          <span className="sr-only"> from {name}</span>
        </Button>
      </div>
    </form>
  );
}
