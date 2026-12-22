import { and, eq, inArray, sum } from "drizzle-orm";
import { settlementOf, type Settlement } from "@/lib/settlement";
import type { Db } from "@/server/db/client";
import { payments, statements } from "@/server/db/schema";

/** Approved money per statement. A statement with none is absent. */
export function receivedByStatement(db: Db, statementIds: string[]): Map<string, number> {
  if (statementIds.length === 0) return new Map();
  const rows = db
    .select({ statementId: payments.statementId, total: sum(payments.amountMinor).mapWith(Number) })
    .from(payments)
    .where(and(eq(payments.status, "APPROVED"), inArray(payments.statementId, statementIds)))
    .groupBy(payments.statementId)
    .all();
  return new Map(rows.map((row) => [row.statementId, row.total ?? 0]));
}

export function settlementFor(db: Db, statement: typeof statements.$inferSelect): Settlement {
  return settlementOf({ ...statement, receivedMinor: receivedByStatement(db, [statement.id]).get(statement.id) ?? 0 });
}
