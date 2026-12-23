"use client";

import { useId, useState } from "react";
import { CopyField } from "@/components/copy-field";
import { QrImage } from "@/components/qr-image";
import type { MethodCard } from "@/lib/method-card";
import { cn } from "@/lib/utils";

interface Props {
  methods: MethodCard[];
  /** On a private link: its token, which is what lets the QR images load without signing in. */
  shareToken?: string;
  /** The picked method, when the caller holds it (the pay form reports the same one). */
  picked?: string;
  onPick?: (id: string) => void;
}

function Details({ method, others, shareToken }: { method: MethodCard; others: boolean; shareToken?: string }) {
  const qr = shareToken ? `/api/s/${shareToken}/qr/${method.id}` : `/api/payment-methods/${method.id}/qr`;
  const instead = method.accountNumber ? "Use the account number above instead." : others ? "Pick another method instead." : "Ask the admin how to pay.";
  return (
    <>
      {method.accountNumber ? <CopyField value={method.accountNumber} label={`${method.label} account number`} /> : null}
      {method.instructions ? <p className="whitespace-pre-line text-muted-foreground">{method.instructions}</p> : null}
      {method.hasQr ? <QrImage key={qr} src={qr} alt={`${method.label} payment QR code`} instead={instead} /> : null}
    </>
  );
}

/** Where to send money: pick one, and only its details show. Only active methods are ever passed in. */
export function PaymentMethodsList({ methods, shareToken, picked, onPick }: Props) {
  const name = useId();
  const [own, setOwn] = useState<string>();
  const selected = methods.find((m) => m.id === (picked ?? own)) ?? methods[0];
  if (!selected) return null;

  if (methods.length === 1) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h3 className="font-display text-xl">{selected.label}</h3>
          {selected.accountName ? <p className="mt-1 font-semibold">{selected.accountName}</p> : null}
        </div>
        <Details method={selected} others={false} shareToken={shareToken} />
      </div>
    );
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 text-sm font-semibold">Where will you send it?</legend>
      {methods.map((method) => {
        const open = method.id === selected.id;
        return (
          <div key={method.id} className={cn("rounded-xl border-2", open ? "border-foreground" : "border-input")}>
            <label
              className={cn(
                "flex min-h-14 cursor-pointer items-center gap-3 rounded-[calc(var(--radius-xl)-2px)] px-4 py-3 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/40",
                open && "bg-secondary",
              )}
            >
              <input
                type="radio"
                name={name}
                value={method.id}
                checked={open}
                onChange={() => (onPick ?? setOwn)(method.id)}
                className="size-5 accent-candy"
              />
              <span className="min-w-0">
                <span className="block font-bold break-words">{method.label}</span>
                {method.accountName ? <span className="block text-sm text-muted-foreground">{method.accountName}</span> : null}
              </span>
            </label>
            {open ? (
              <div className="flex flex-col gap-4 p-4">
                <Details method={method} others shareToken={shareToken} />
              </div>
            ) : null}
          </div>
        );
      })}
    </fieldset>
  );
}
