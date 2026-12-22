import type { StatementStatus } from "@/lib/enums";
import { formatMinor } from "@/lib/money";

export interface SettlementInput {
  status: StatementStatus;
  amountMinor: number;
  outstandingMinor: number;
  receivedMinor: number;
  /** What a report waiting for the admin says was sent; absent means the whole balance. */
  pendingMinor?: number;
}

export interface Settlement {
  collectibleMinor: number;
  receivedMinor: number;
  outstandingMinor: number;
  awaitingMinor: number;
  waivedMinor: number;
  overpaidMinor: number;
}

/** Where one statement stands, from money actually received rather than its "paid" status. */
export function settlementOf(st: SettlementInput): Settlement {
  const collectibleMinor = st.status === "CANCELLED" ? 0 : st.amountMinor;
  // Whatever is no longer owed but never arrived was waived; whatever arrived beyond it was overpaid.
  const gap = collectibleMinor - st.outstandingMinor - st.receivedMinor;
  return {
    collectibleMinor,
    receivedMinor: st.receivedMinor,
    outstandingMinor: st.outstandingMinor,
    awaitingMinor: st.status === "UNDER_VERIFICATION" ? Math.min(st.pendingMinor ?? st.outstandingMinor, st.outstandingMinor) : 0,
    waivedMinor: Math.max(0, gap),
    overpaidMinor: Math.max(0, -gap),
  };
}

export function settlementTotals(rows: SettlementInput[]): Settlement {
  return rows.map(settlementOf).reduce(
    (sum, s) => ({
      collectibleMinor: sum.collectibleMinor + s.collectibleMinor,
      receivedMinor: sum.receivedMinor + s.receivedMinor,
      outstandingMinor: sum.outstandingMinor + s.outstandingMinor,
      awaitingMinor: sum.awaitingMinor + s.awaitingMinor,
      waivedMinor: sum.waivedMinor + s.waivedMinor,
      overpaidMinor: sum.overpaidMinor + s.overpaidMinor,
    }),
    { collectibleMinor: 0, receivedMinor: 0, outstandingMinor: 0, awaitingMinor: 0, waivedMinor: 0, overpaidMinor: 0 },
  );
}

/** "₱100.00 waived · ₱50.00 overpaid", or null when neither applies. */
export function differenceNote({ waivedMinor, overpaidMinor }: Settlement, currency: string): string | null {
  const parts = [
    waivedMinor > 0 ? `${formatMinor(waivedMinor, currency)} waived` : null,
    overpaidMinor > 0 ? `${formatMinor(overpaidMinor, currency)} overpaid` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Some money has arrived and some is still owed. */
export function isPartlyPaid(st: { amountMinor: number; outstandingMinor?: number; receivedMinor?: number }): boolean {
  const { amountMinor, outstandingMinor = amountMinor, receivedMinor = 0 } = st;
  return receivedMinor > 0 && outstandingMinor > 0 && outstandingMinor < amountMinor;
}

/** "Received ₱300.00 · ₱200.00 left" */
export function receivedLine(st: { receivedMinor: number; outstandingMinor: number }, currency: string): string {
  return `Received ${formatMinor(st.receivedMinor, currency)} · ${formatMinor(st.outstandingMinor, currency)} left`;
}

/** What a statement would owe if this row were undone, worked out from the other approved rows. */
export function owedWithout(
  amountMinor: number,
  rows: { id: string; status: string; amountMinor: number; waivedMinor: number }[],
  id: string,
): number {
  const covered = rows.filter((r) => r.status === "APPROVED" && r.id !== id).reduce((sum, r) => sum + r.amountMinor + r.waivedMinor, 0);
  return Math.max(0, amountMinor - covered);
}

/** What arrived and how it differed, or null when the payment matched (or nothing has settled). */
export function settlementNote(settlement: Settlement, currency: string): string | null {
  const difference = differenceNote(settlement, currency);
  return difference ? `Received ${formatMinor(settlement.receivedMinor, currency)} · ${difference}` : null;
}
