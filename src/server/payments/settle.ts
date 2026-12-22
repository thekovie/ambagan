import { and, eq, sum } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { payments, statements } from "@/server/db/schema";

type Statement = typeof statements.$inferSelect;

/**
 * The one place a balance and status follow from the payment rows: after approving, recording, waiving and undoing.
 * Call it inside the transaction that changed them. A cancelled statement stays cancelled and owes nothing.
 */
export function resettle(t: Db, statementId: string, now: Date): Statement {
  const statement = t.select().from(statements).where(eq(statements.id, statementId)).get()!;
  const own = eq(payments.statementId, statementId);
  const settled = t
    .select({ amount: sum(payments.amountMinor).mapWith(Number), waived: sum(payments.waivedMinor).mapWith(Number) })
    .from(payments)
    .where(and(own, eq(payments.status, "APPROVED")))
    .get();
  const pending = t.select({ id: payments.id }).from(payments).where(and(own, eq(payments.status, "PENDING"))).get();

  const cancelled = statement.status === "CANCELLED";
  const outstandingMinor = cancelled ? 0 : Math.max(0, statement.amountMinor - (settled?.amount ?? 0) - (settled?.waived ?? 0));
  const status = cancelled
    ? "CANCELLED"
    : pending
      ? "UNDER_VERIFICATION"
      : outstandingMinor === 0
        ? "PAID"
        : statement.dueAt.getTime() < now.getTime()
          ? "OVERDUE"
          : "UNPAID";
  return t.update(statements).set({ status, outstandingMinor }).where(eq(statements.id, statementId)).returning().get();
}
