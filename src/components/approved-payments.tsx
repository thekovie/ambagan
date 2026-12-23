import Link from "next/link";
import { entryLine } from "@/lib/payment-entry";
import { cn } from "@/lib/utils";
import type { approvedPayments } from "@/server/payments/received";

interface Props {
  payments: ReturnType<typeof approvedPayments>;
  currency: string;
  /** Where each payment's acknowledgment lives, without the id. */
  base: string;
  className?: string;
}

export function ApprovedPayments({ payments, currency, base, className }: Props) {
  if (payments.length === 0) return null;
  return (
    <section aria-labelledby="payments" className={cn("sheet flex flex-col gap-2 p-5 sm:p-6", className)}>
      <h2 id="payments" className="font-display text-title">
        Payments
      </h2>
      <ul className="divide-y divide-border">
        {payments.map((payment) => (
          <li key={payment.id} className="flex flex-col py-2">
            <span className="font-bold tabular-nums">{entryLine(payment, currency)}</span>
            <Link href={`${base}/${payment.id}`} prefetch={false} className="inline-flex min-h-11 items-center self-start text-sm font-semibold underline underline-offset-4">
              Payment acknowledgment<span className="sr-only"> for {entryLine(payment, currency)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
