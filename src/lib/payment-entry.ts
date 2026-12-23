import { formatShortDate } from "@/lib/dates";
import type { PaymentSource, StatementStatus } from "@/lib/enums";
import { formatMinor } from "@/lib/money";

interface Row {
  amountMinor: number;
  waivedMinor: number;
  method: string | null;
  date: Date | null;
  recordedAt: Date;
  source: PaymentSource;
}

/** What a member or guest is told when the newest row of their statement was undone, or null. */
export function reversedNotice(latest: { status: string; amountMinor: number; reversalReason: string | null } | null): string | null {
  if (latest?.status !== "REVERSED") return null;
  const what = latest.amountMinor === 0 ? "The admin undid a waiver" : "The admin reversed your last payment";
  const reason = latest.reversalReason?.replace(/[.\s]+$/, "");
  return `${what}${reason ? `: ${reason}` : ""}.`;
}

/** "₱300.00 · Cash · Dec 20", or "Waived ₱200.00" for a row with no money (never "₱0.00"). */
export function entryLine(row: Row, currency: string): string {
  const day = row.date ? formatShortDate(row.date) : `${row.source === "ADMIN" ? "Recorded" : "Reported"} ${formatShortDate(row.recordedAt)}`;
  if (row.amountMinor === 0) return `Waived ${formatMinor(row.waivedMinor, currency)} · ${day}`;
  const waived = row.waivedMinor > 0 ? ` · ${formatMinor(row.waivedMinor, currency)} waived` : "";
  return `${formatMinor(row.amountMinor, currency)} · ${row.method ?? "Not specified"} · ${day}${waived}`;
}

export interface PaymentNoticeInput {
  /** What the person sees, so an unpaid statement past its due day is OVERDUE. */
  status: StatementStatus;
  /** The newest payment row of the statement. */
  latest: { status: string; amountMinor: number; declineReason: string | null; reversalReason: string | null; submittedAt: Date } | null;
  receivedMinor: number;
  outstandingMinor: number;
  currency: string;
}

export interface PaymentNotice {
  tone: "warn" | "wait" | "done";
  text: string;
  /** The next step offered with it. */
  next?: "resubmit" | "acknowledgment";
}

/** The one thing a member or guest is told about their latest payment, or null. A cancelled statement says its own. */
export function paymentNotice({ status, latest, receivedMinor, outstandingMinor, currency }: PaymentNoticeInput): PaymentNotice | null {
  const money = (minor: number) => formatMinor(minor, currency);
  if (status === "CANCELLED") return null;
  if (status === "PAID") return { tone: "done", text: "All settled. Thank you for chipping in!" };
  if (!latest) return null;
  if (status === "UNDER_VERIFICATION") {
    const sent = `You reported ${money(latest.amountMinor)} on ${formatShortDate(latest.submittedAt)}.`;
    return { tone: "wait", text: `${sent} The admin will check that the money arrived.` };
  }
  if (latest.status === "DECLINED") {
    const reason = latest.declineReason?.replace(/[.\s]+$/, "");
    return { tone: "warn", text: `Your ${money(latest.amountMinor)} report was declined${reason ? `: ${reason}` : ""}.`, next: "resubmit" };
  }
  const reversed = reversedNotice(latest);
  if (reversed) return { tone: "warn", text: reversed, ...(latest.amountMinor > 0 ? { next: "resubmit" as const } : {}) };
  // A waiver alone brings in nothing: never "₱0.00 confirmed".
  if (latest.status !== "APPROVED" || receivedMinor <= 0) return null;
  return { tone: "done", text: `${money(receivedMinor)} confirmed. ${money(outstandingMinor)} left.`, next: "acknowledgment" };
}
