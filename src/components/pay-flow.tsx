"use client";

import { useRef, useState, type ComponentProps } from "react";
import { PaymentForm } from "@/app/(member)/pay/[statementId]/payment-form";
import { CopyField } from "@/components/copy-field";
import { PaymentMethodsList } from "@/components/payment-methods-list";
import type { MethodCard } from "@/lib/method-card";

type FormProps = Omit<ComponentProps<typeof PaymentForm>, "destination" | "onChangeDestination" | "goneNote">;

interface Props extends FormProps {
  methods: MethodCard[];
  /** The statement's reference, to put in the transfer note. */
  reference: string;
  shareToken?: string;
  /** The form remounts when this changes, so a report after a decline or reversal gets a new id. */
  latestPaymentId?: string;
}

/** The two steps of paying. They share the picked method, so what is shown is what gets reported. */
export function PayFlow({ methods, reference, shareToken, latestPaymentId, ...form }: Props) {
  const [pick, setPick] = useState({ id: methods[0].id, label: methods[0].label });
  const found = methods.find((m) => m.id === pick.id);
  const selected = found ?? methods[0];
  const picker = useRef<HTMLElement>(null);
  const onPick = (id: string) => setPick({ id, label: methods.find((m) => m.id === id)!.label });

  return (
    <>
      <section ref={picker} aria-labelledby="where" className="sheet flex flex-col gap-4 p-5 sm:p-6">
        <h2 id="where" className="font-display text-title">
          1. Send the money
        </h2>
        <p className="text-muted-foreground">Pay from your own wallet or bank app using one of these, then come back here.</p>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">Amount</p>
          <CopyField value={(form.outstandingMinor / 100).toFixed(2)} label="Amount" />
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">Put this in the transfer note</p>
          <CopyField value={reference} label="Statement reference" />
        </div>
        <PaymentMethodsList methods={methods} shareToken={shareToken} picked={selected.id} onPick={onPick} />
      </section>

      <section aria-labelledby="report" className="sheet flex flex-col gap-4 p-5 sm:p-6">
        <h2 id="report" className="font-display text-title">
          2. Tell us what you sent
        </h2>
        <PaymentForm
          key={latestPaymentId ?? "first"}
          {...form}
          destination={{ id: selected.id, label: selected.label }}
          onChangeDestination={methods.length > 1 ? () => picker.current?.querySelector<HTMLInputElement>("input[type=radio]:checked")?.focus() : undefined}
          goneNote={found ? null : `${pick.label} is no longer available. Check where you sent the money.`}
        />
      </section>
    </>
  );
}
