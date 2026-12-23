import type { StatementStatus } from "@/lib/enums";

/** What a pill can say. "Partly paid" is worked out from the balance for display, never stored. */
export type ShownStatus = StatementStatus | "PARTLY_PAID";

export type StatusIcon = "circle-half" | "circle-dashed" | "hourglass" | "check" | "alert-triangle" | "ban";

/** Every status carries a word and an icon: colour is never the only signal. */
export const STATUS_META: Record<ShownStatus, { label: string; icon: StatusIcon }> = {
  UNPAID: { label: "Unpaid", icon: "circle-dashed" },
  UNDER_VERIFICATION: { label: "Awaiting confirmation", icon: "hourglass" },
  PAID: { label: "Paid", icon: "check" },
  PARTLY_PAID: { label: "Partly paid", icon: "circle-half" },
  OVERDUE: { label: "Overdue", icon: "alert-triangle" },
  CANCELLED: { label: "Cancelled", icon: "ban" },
};

export type StatusAction = { kind: "submit" | "view-submission" | "view-payment" | "view"; label: string };

export function statusAction(status: StatementStatus): StatusAction {
  switch (status) {
    case "UNPAID":
    case "OVERDUE":
      return { kind: "submit", label: "Pay now" };
    case "UNDER_VERIFICATION":
      return { kind: "view-submission", label: "View submission" };
    case "PAID":
      return { kind: "view-payment", label: "View payment details" };
    case "CANCELLED":
      return { kind: "view", label: "View statement" };
  }
}
