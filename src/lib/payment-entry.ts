import { formatShortDate } from "@/lib/dates";
import type { PaymentSource } from "@/lib/enums";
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
