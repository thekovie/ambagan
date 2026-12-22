import { and, eq, inArray } from "drizzle-orm";
import { computeSplit, splitInputSchema, type SplitIssue } from "@/lib/split";
import { recordAudit } from "@/server/audit";
import { cancelStatementIn, CANCELLABLE, type Statement } from "@/server/billing/statements";
import { manilaDateKey, periodOf } from "@/server/billing/period";
import { referenceSuffix } from "@/server/billing/reference";
import type { Db } from "@/server/db/client";
import { bills, statements, users } from "@/server/db/schema";
import { notifyStatementEvent } from "@/server/email/notify";
import { normalizeAllowedIds } from "@/server/payments/methods";
import { cleanBillFields, insertShareStatement, isActiveAdmin, type Bill } from "./create";
import { findEditBlocker, isLockedByOther } from "./edit-lock";
import { ensureOneOffPlan } from "./one-off-plan";

const asDb = (tx: unknown) => tx as Db;

const REMOVED_REASON = "Removed from this ambag";

export interface UpdateBillInput {
  billId: string;
  title: string;
  note?: string | null;
  dueDate: string;
  split: unknown;
  /** The methods members may use; omitted = leave as saved. */
  allowedMethodIds?: string[];
  /** The revision the admin's form was opened on: a save from an older one is refused. */
  expectedRevision: number;
  actorId: string;
  now?: Date;
  /** Test seam for forcing reference collisions. */
  suffix?: () => string;
}

export type UpdateBillResult =
  | { ok: true; bill: Bill; changed: boolean }
  | {
      ok: false;
      error:
        | "FORBIDDEN"
        | "NOT_FOUND"
        | "BILL_CANCELLED"
        | "STALE_REVISION"
        | "LOCKED_BY_OTHER"
        | "NO_METHOD"
        | "TITLE_REQUIRED"
        | "TITLE_TOO_LONG"
        | "NOTE_TOO_LONG"
        | "INVALID_DUE_DATE"
        | "DUE_IN_PAST"
        | "UNKNOWN_PARTICIPANT"
        | "NOBODY_TO_COLLECT_FROM";
    }
  | { ok: false; error: "PAYMENT_ARRIVED" | "HAS_MONEY"; name: string }
  | { ok: false; error: "SPLIT_INVALID"; issues: SplitIssue[] };

/**
 * Edits an ambag nobody has paid or reported paying yet. Recomputes the split with the bill's own seed (so odd
 * centavos stay where they were), updates each person's statement, cancels people taken out, adds or reactivates
 * people put in, and emails whoever's share or due date changed. One immediate transaction, so a payment report
 * either lands first (this is refused) or after (it is refused for the new amount).
 * Sending the same edit twice is not an error: the second sees the stored state already equals it.
 */
export function updateBill(db: Db, input: UpdateBillInput): UpdateBillResult {
  const now = input.now ?? new Date();
  if (!isActiveAdmin(db, input.actorId)) return { ok: false, error: "FORBIDDEN" };

  const fields = cleanBillFields(input);
  if (!fields.ok) return fields;
  const outcome = computeSplit(input.split, input.billId);
  if (!outcome.ok) return { ok: false, error: "SPLIT_INVALID", issues: outcome.issues };

  return db.transaction((tx): UpdateBillResult => {
    const t = asDb(tx);
    // Checked again under the write lock: an admin demoted a moment ago must not slip through.
    if (!isActiveAdmin(t, input.actorId)) return { ok: false, error: "FORBIDDEN" };
    const bill = t.select().from(bills).where(eq(bills.id, input.billId)).get();
    if (!bill) return { ok: false, error: "NOT_FOUND" };
    if (bill.cancelledAt) return { ok: false, error: "BILL_CANCELLED" };

    const methods = input.allowedMethodIds ? normalizeAllowedIds(t, input.allowedMethodIds) : { ok: true as const, value: bill.allowedMethodIds };
    if (!methods.ok) return { ok: false, error: "NO_METHOD" };
    const splitInput = splitInputSchema.parse(input.split);

    const sameAsStored =
      bill.title === fields.title &&
      bill.note === fields.note &&
      bill.dueAt.getTime() === fields.dueAt.getTime() &&
      bill.allowedMethodIds === methods.value &&
      JSON.stringify(bill.splitInput) === JSON.stringify(splitInput);
    if (sameAsStored) return { ok: true, bill, changed: false };

    if (isLockedByOther(bill, input.actorId, now)) return { ok: false, error: "LOCKED_BY_OTHER" };
    const blocker = findEditBlocker(t, bill.id);
    if (blocker) return { ok: false, error: blocker.paid ? "HAS_MONEY" : "PAYMENT_ARRIVED", name: blocker.name };
    if (bill.revision !== input.expectedRevision) return { ok: false, error: "STALE_REVISION" };
    // A past due date is only kept, never newly chosen.
    if (input.dueDate < manilaDateKey(now) && input.dueDate !== manilaDateKey(bill.dueAt)) return { ok: false, error: "DUE_IN_PAST" };

    const rows = t.select().from(statements).where(eq(statements.billId, bill.id)).all();
    const holding = new Set(rows.filter((r) => r.status !== "CANCELLED").map((r) => r.userId));
    const collecting = outcome.result.shares.filter((share) => share.userId !== bill.createdBy && share.amountMinor > 0);
    if (collecting.length === 0) return { ok: false, error: "NOBODY_TO_COLLECT_FROM" };

    // Someone already on the bill stays even if deactivated since; a new person must be active.
    const newcomers = outcome.result.shares.map((s) => s.userId).filter((id) => !holding.has(id) && id !== bill.createdBy);
    const active = newcomers.length
      ? t.select({ id: users.id }).from(users).where(and(inArray(users.id, newcomers), eq(users.isActive, true))).all().length
      : 0;
    if (active !== newcomers.length) return { ok: false, error: "UNKNOWN_PARTICIPANT" };

    const revision = bill.revision + 1;
    const updated = t
      .update(bills)
      .set({
        title: fields.title,
        note: fields.note,
        totalMinor: outcome.result.totalMinor,
        splitMethod: outcome.result.method,
        splitInput,
        splitResult: outcome.result,
        engineVersion: outcome.result.engine,
        dueAt: fields.dueAt,
        allowedMethodIds: methods.value,
        revision,
        editingBy: null,
        editingUntil: null,
      })
      .where(eq(bills.id, bill.id))
      .returning()
      .get();

    const touched = applyShares(t, { bill: updated, rows, collecting, now, suffix: input.suffix ?? referenceSuffix });
    for (const row of rows.filter((r) => CANCELLABLE.includes(r.status) && !collecting.some((c) => c.userId === r.userId))) {
      // Checked above, under the same write lock: cannot fail, and if it somehow does everything rolls back.
      if (!cancelStatementIn(t, { statementId: row.id, actorId: input.actorId, reason: REMOVED_REASON, now }).ok) throw new Error(`Could not remove ${row.id}`);
    }

    recordAudit(t, {
      actorId: input.actorId,
      action: "bill.updated",
      entityType: "bill",
      entityId: bill.id,
      metadata: { title: fields.title, totalMinor: updated.totalMinor, revision, collectingFrom: collecting.length },
    });
    for (const { statement, type } of touched) {
      notifyStatementEvent(t, { type, statement, dedupeKey: `${type}:${updated.id}:${revision}:${statement.userId}`, now });
    }
    return { ok: true, bill: updated, changed: true };
  }, { behavior: "immediate" });
}

/** Brings every collecting person's statement in line with the new split; returns those who should hear about it. */
function applyShares(
  t: Db,
  args: { bill: Bill; rows: Statement[]; collecting: { userId: string; amountMinor: number }[]; now: Date; suffix: () => string },
): { statement: Statement; type: "SOA_GENERATED" | "BILL_UPDATED" }[] {
  const { bill, rows, collecting, now, suffix } = args;
  const plan = ensureOneOffPlan(t);
  const touched: { statement: Statement; type: "SOA_GENERATED" | "BILL_UPDATED" }[] = [];

  for (const share of collecting) {
    const current = rows.find((r) => r.userId === share.userId);
    if (!current) {
      const statement = insertShareStatement(t, { plan, period: periodOf(now), bill, userId: share.userId, amountMinor: share.amountMinor, now, suffix });
      touched.push({ statement, type: "SOA_GENERATED" });
      continue;
    }
    const back = current.status === "CANCELLED";
    const changed = back || current.amountMinor !== share.amountMinor || current.dueAt.getTime() !== bill.dueAt.getTime();
    // A later due date takes an overdue share back to unpaid; a cancelled one is revived on its own row (the
    // reference and private link stay), since a second statement for this person on this bill is not allowed.
    const status = back || (current.status === "OVERDUE" && bill.dueAt > now) ? "UNPAID" : current.status;
    const statement = t
      .update(statements)
      .set({
        subscriptionName: bill.title,
        amountMinor: share.amountMinor,
        outstandingMinor: share.amountMinor,
        dueAt: bill.dueAt,
        status,
        ...(back ? { cancelledAt: null, cancelReason: null } : {}),
      })
      .where(eq(statements.id, current.id))
      .returning()
      .get();
    if (changed) touched.push({ statement, type: back ? "SOA_GENERATED" : "BILL_UPDATED" });
  }
  return touched;
}
