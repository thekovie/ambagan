import { Check, Hourglass, Undo2, X } from "lucide-react";
import type { PaymentStatus } from "@/lib/enums";
import { cn } from "@/lib/utils";

// Reuses the statement pill colours: waiting = tangerine, approved = lime, declined = magenta, reversed = the cancelled one.
const META: Record<PaymentStatus, { label: string; statementStatus: string; Icon: typeof Check }> = {
  PENDING: { label: "Awaiting confirmation", statementStatus: "UNDER_VERIFICATION", Icon: Hourglass },
  APPROVED: { label: "Approved", statementStatus: "PAID", Icon: Check },
  DECLINED: { label: "Declined", statementStatus: "OVERDUE", Icon: X },
  REVERSED: { label: "Reversed", statementStatus: "CANCELLED", Icon: Undo2 },
};

/** Status capsule for a payment report. Word + icon + colour, never colour alone. */
export function PaymentPill({ status, label, className }: { status: PaymentStatus; label?: string; className?: string }) {
  const { statementStatus, Icon, ...meta } = META[status];
  return (
    <span className={cn("pill", className)} data-status={statementStatus}>
      {label ?? meta.label}
      <span className="pill-chip">
        <Icon className="size-3" strokeWidth={3} aria-hidden="true" />
      </span>
    </span>
  );
}
