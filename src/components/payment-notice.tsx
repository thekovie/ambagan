import { CircleCheck, Hourglass, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { PaymentNotice as Notice } from "@/lib/payment-entry";
import { cn } from "@/lib/utils";

const ICONS = { warn: TriangleAlert, wait: Hourglass, done: CircleCheck };

interface Props {
  notice: Notice | null;
  resubmitHref: string;
  /** The newest approved payment's page. */
  acknowledgmentHref?: string;
  className?: string;
}

/** The one notice about the latest payment, with its next step. */
export function PaymentNotice({ notice, resubmitHref, acknowledgmentHref, className }: Props) {
  if (!notice) return null;
  const Icon = ICONS[notice.tone];
  const href = notice.next === "resubmit" ? resubmitHref : notice.next === "acknowledgment" ? acknowledgmentHref : undefined;
  return (
    <div role="status" className={cn("flex items-start gap-3 rounded-2xl p-4 font-semibold", notice.tone === "warn" ? "bg-st-butter text-st-ink" : "bg-secondary", className)}>
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 break-words">
        <p>{notice.text}</p>
        {href ? (
          <Link href={href} prefetch={false} className="inline-flex min-h-11 items-center underline underline-offset-4">
            {notice.next === "resubmit" ? "Resubmit payment" : "Payment acknowledgment"}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
