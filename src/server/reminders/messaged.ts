import { and, inArray } from "drizzle-orm";
import { isActiveAdmin } from "@/server/bills/create";
import type { Db } from "@/server/db/client";
import { statements } from "@/server/db/schema";

/** A message asking for these was copied or shared. Only money still owed counts: a thank-you is not a reminder. */
export function markMessaged(db: Db, input: { statementIds: string[]; actorId: string; now?: Date }): boolean {
  if (!isActiveAdmin(db, input.actorId)) return false;
  if (input.statementIds.length === 0) return true;
  db.update(statements)
    .set({ lastMessagedAt: input.now ?? new Date() })
    .where(and(inArray(statements.id, input.statementIds), inArray(statements.status, ["UNPAID", "OVERDUE"])))
    .run();
  return true;
}
