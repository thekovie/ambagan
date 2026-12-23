import { eq } from "drizzle-orm";
import type { PaymentStatus, StatementStatus } from "@/lib/enums";
import type { Settlement } from "@/lib/settlement";
import { effectiveStatus } from "@/lib/statement-view";
import { shareOf, type ShareView } from "@/server/bills";
import type { Db } from "@/server/db/client";
import { bills, statements, users } from "@/server/db/schema";
import { listMethodsForStatement } from "@/server/payments/methods";
import { latestPaymentOf, settlementFor } from "@/server/payments/received";

type Statement = typeof statements.$inferSelect;
type User = typeof users.$inferSelect;

export interface ShareMethod {
  id: string;
  label: string;
  accountName: string | null;
  accountNumber: string | null;
  instructions: string | null;
  hasQr: boolean;
}

export interface ShareLinkView {
  statement: Statement & { receivedMinor: number };
  /** What the person sees: an unpaid statement past its due day reads as overdue. */
  status: StatementStatus;
  /** Only this person's slice of the bill: never anyone else's name, amount or id. */
  share: ShareView;
  settlement: Settlement;
  /** True while a payment can still be reported (unpaid or overdue). */
  payable: boolean;
  /** Where they can send the money: only the accounts switched on. */
  methods: ShareMethod[];
  /** Their most recent payment row, so the page can say why it was declined or reversed. */
  latestPayment: { id: string; status: PaymentStatus; amountMinor: number; declineReason: string | null; reversalReason: string | null; submittedAt: Date } | null;
}

/** Everything a private-link page needs for one statement. The caller has already verified the link. */
export function getShareLinkView(db: Db, access: { statement: Statement; user: User }, now = new Date()): ShareLinkView {
  const { statement } = access;
  const bill = db.select().from(bills).where(eq(bills.id, statement.billId ?? "")).get();
  const share = bill ? shareOf(bill, statement.userId) : null;
  if (!share) throw new Error("A share link was opened for a statement that is not part of a bill");

  const status = effectiveStatus(statement, now);
  const settlement = settlementFor(db, statement);

  return {
    statement: { ...statement, receivedMinor: settlement.receivedMinor },
    status,
    share,
    settlement,
    payable: status === "UNPAID" || status === "OVERDUE",
    methods: listMethodsForStatement(db, statement).map((m) => ({
      id: m.id,
      label: m.label,
      accountName: m.accountName,
      accountNumber: m.accountNumber,
      instructions: m.instructions,
      hasQr: Boolean(m.qrFile),
    })),
    latestPayment: latestPaymentOf(db, statement.id),
  };
}
