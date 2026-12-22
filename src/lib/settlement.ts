import type { StatementStatus } from "@/lib/enums";
import { formatMinor } from "@/lib/money";

export interface SettlementInput {
  status: StatementStatus;
  amountMinor: number;
  outstandingMinor: number;
  receivedMinor: number;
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
    awaitingMinor: st.status === "UNDER_VERIFICATION" ? st.outstandingMinor : 0,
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

/** What arrived and how it differed, or null when the payment matched (or nothing has settled). */
export function settlementNote(settlement: Settlement, currency: string): string | null {
  const difference = differenceNote(settlement, currency);
  return difference ? `Received ${formatMinor(settlement.receivedMinor, currency)} · ${difference}` : null;
}
