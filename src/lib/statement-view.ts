import type { StickerProps } from "@/components/sticker";
import { formatDate } from "@/lib/dates";
import type { StatementStatus } from "@/lib/enums";
import { formatMinor } from "@/lib/money";
import { isPartlyPaid } from "@/lib/settlement";
import type { ShownStatus } from "@/lib/status";
import { periodLabel } from "@/server/billing/period";

/** The fields of a statement row that the display layer needs. */
export interface StatementLike {
  reference: string;
  /** "YYYY-MM" */
  period: string;
  status: StatementStatus;
  subscriptionName: string;
  amountMinor: number;
  /** Both needed to show a statement as partly paid. */
  outstandingMinor?: number;
  receivedMinor?: number;
  currency: string;
  dueAt: Date;
  cancelledAt: Date | null;
  /** Set for a share of an ambag bill; those read "Ambag" where a monthly statement shows its month. */
  billId?: string | null;
}

/** What the sticker's date line says for each status. */
export function statementDateLabel(st: Pick<StatementLike, "status" | "dueAt" | "cancelledAt">): string {
  switch (st.status) {
    case "UNPAID":
      return `Due ${formatDate(st.dueAt)}`;
    case "OVERDUE":
      return `Was due ${formatDate(st.dueAt)}`;
    case "UNDER_VERIFICATION":
      return "Awaiting verification";
    case "PAID":
      return "Settled";
    case "CANCELLED":
      return st.cancelledAt ? `Cancelled ${formatDate(st.cancelledAt)}` : "Cancelled";
  }
}

/** What a statement is called in lists: "Spotify · October 2026", or "Dinner at Gerry's · Ambag" for a share of a bill. */
export function statementTitle(st: Pick<StatementLike, "subscriptionName" | "period" | "billId">): string {
  return `${st.subscriptionName} · ${st.billId ? "Ambag" : periodLabel(st.period)}`;
}

export type StatementStickerProps = Pick<
  StickerProps,
  "status" | "paidLine" | "subscriptionName" | "periodLabel" | "amountMinor" | "currency" | "dateLabel" | "reference"
>;

/**
 * The status to show. The daily job persists OVERDUE, but a statement whose due day has
 * ended must never read "Unpaid" just because the job hasn't run yet.
 */
export function effectiveStatus(st: Pick<StatementLike, "status" | "dueAt">, now = new Date()): StatementStatus {
  return st.status === "UNPAID" && st.dueAt.getTime() < now.getTime() ? "OVERDUE" : st.status;
}

/** The pill to show: overdue and under verification win over "Partly paid". */
export function shownStatus(st: Pick<StatementLike, "status" | "dueAt" | "amountMinor" | "outstandingMinor" | "receivedMinor">, now = new Date()): ShownStatus {
  const status = effectiveStatus(st, now);
  return status === "UNPAID" && isPartlyPaid(st) ? "PARTLY_PAID" : status;
}

export function stickerProps(st: StatementLike, now = new Date()): StatementStickerProps {
  const status = effectiveStatus(st, now);
  const partly = isPartlyPaid(st);
  return {
    status,
    ...(partly ? { paidLine: `${formatMinor(st.receivedMinor!, st.currency)} of ${formatMinor(st.amountMinor, st.currency)} paid` } : {}),
    subscriptionName: st.subscriptionName,
    periodLabel: st.billId ? "Ambag" : periodLabel(st.period),
    amountMinor: partly ? st.outstandingMinor! : st.amountMinor,
    currency: st.currency,
    dateLabel: statementDateLabel({ ...st, status }),
    reference: st.reference,
  };
}
