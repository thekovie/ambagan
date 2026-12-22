import { AlertTriangle, Ban, Check, CircleDashed, Contrast, Hourglass } from "lucide-react";
import { STATUS_META, type ShownStatus, type StatusIcon } from "@/lib/status";
import { cn } from "@/lib/utils";

const ICONS: Record<StatusIcon, typeof Check> = {
  "circle-dashed": CircleDashed,
  "circle-half": Contrast,
  hourglass: Hourglass,
  check: Check,
  "alert-triangle": AlertTriangle,
  ban: Ban,
};

/** Capsule with the status word and an icon chip: colour is never the only signal. */
export function StatusPill({ status, className }: { status: ShownStatus; className?: string }) {
  const { label, icon } = STATUS_META[status];
  const Icon = ICONS[icon];
  return (
    <span className={cn("pill", className)} data-status={status === "PARTLY_PAID" ? "UNPAID" : status}>
      {label}
      <span className="pill-chip">
        <Icon className={cn("size-3", icon === "circle-half" && "[&_path]:fill-current")} strokeWidth={3} aria-hidden="true" />
      </span>
    </span>
  );
}
