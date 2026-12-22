import { and, eq } from "drizzle-orm";
import { CANCELLABLE } from "@/server/billing/statements";
import type { Statement } from "@/server/billing/statements";
import type { Db } from "@/server/db/client";
import { hasMoney } from "@/server/payments/received";
import { bills, statements, users } from "@/server/db/schema";
import { isActiveAdmin } from "./create";

const asDb = (tx: unknown) => tx as Db;

/** How long a claimed lock lasts without a heartbeat: a closed tab frees the bill by itself. */
export const EDIT_LOCK_MS = 5 * 60 * 1000;

const nameOf = (db: Db, userId: string | null): string => {
  const user = userId ? db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, userId)).get() : undefined;
  return user?.name?.trim() || user?.email || "The admin";
};

/**
 * The first person whose share can no longer be changed (they reported or paid), or null when the ambag is still editable.
 * `paid` means money is recorded, so undoing it unlocks the ambag; otherwise a report is waiting.
 */
export function findEditBlocker(db: Db, billId: string): { name: string; paid?: true } | null {
  const rows = db.select().from(statements).where(eq(statements.billId, billId)).all();
  const active = rows.filter((row) => row.status !== "CANCELLED");
  const paid = active.find((row) => hasMoney(db, row.id));
  if (paid) return { name: nameOf(db, paid.userId), paid: true };
  const blocker = active.find((row) => !CANCELLABLE.includes(row.status));
  return blocker ? { name: nameOf(db, blocker.userId) } : null;
}

export type ClaimResult =
  | { ok: true; revision: number }
  | { ok: false; error: "FORBIDDEN" | "NOT_FOUND" | "BILL_CANCELLED" }
  | { ok: false; error: "PAYMENT_ARRIVED" | "HAS_MONEY" | "LOCKED_BY_OTHER"; name: string };

/**
 * Takes (or renews) the edit lock on an ambag for this admin, as long as nobody has reported a payment and no other
 * admin holds a live lock. The lock lasts EDIT_LOCK_MS; the edit page renews it while it is open.
 */
export function claimEditLock(db: Db, input: { billId: string; actorId: string; now?: Date }): ClaimResult {
  const now = input.now ?? new Date();
  if (!isActiveAdmin(db, input.actorId)) return { ok: false, error: "FORBIDDEN" };

  return db.transaction((tx): ClaimResult => {
    const t = asDb(tx);
    const bill = t.select().from(bills).where(eq(bills.id, input.billId)).get();
    if (!bill) return { ok: false, error: "NOT_FOUND" };
    if (bill.cancelledAt) return { ok: false, error: "BILL_CANCELLED" };
    const blocker = findEditBlocker(t, bill.id);
    if (blocker) return { ok: false, error: blocker.paid ? "HAS_MONEY" : "PAYMENT_ARRIVED", name: blocker.name };
    if (isLockedByOther(bill, input.actorId, now)) return { ok: false, error: "LOCKED_BY_OTHER", name: nameOf(t, bill.editingBy) };

    t.update(bills).set({ editingBy: input.actorId, editingUntil: new Date(now.getTime() + EDIT_LOCK_MS) }).where(eq(bills.id, bill.id)).run();
    return { ok: true, revision: bill.revision };
  }, { behavior: "immediate" });
}

export const isLockedByOther = (bill: { editingBy: string | null; editingUntil: Date | null }, actorId: string, now: Date): boolean =>
  bill.editingUntil !== null && bill.editingUntil > now && bill.editingBy !== actorId;

/** Lets go of the lock, but only if this admin holds it. */
export function releaseEditLock(db: Db, input: { billId: string; actorId: string }): void {
  db.update(bills)
    .set({ editingBy: null, editingUntil: null })
    .where(and(eq(bills.id, input.billId), eq(bills.editingBy, input.actorId)))
    .run();
}

export interface EditStatus {
  locked: boolean;
  /** Who is editing, for the banner; null when nobody is. */
  by: string | null;
  revision: number;
  /** What is owed right now, so a page left open can take the new amount. */
  amountMinor: number;
}

/** What a payment page needs to know about its ambag being edited. A monthly statement is never locked. */
export function editStatusFor(db: Db, statement: Pick<Statement, "billId" | "outstandingMinor">, now = new Date()): EditStatus {
  const bill = statement.billId ? db.select().from(bills).where(eq(bills.id, statement.billId)).get() : undefined;
  const locked = Boolean(bill?.editingUntil && bill.editingUntil > now);
  return { locked, by: locked ? nameOf(db, bill?.editingBy ?? null) : null, revision: bill?.revision ?? 0, amountMinor: statement.outstandingMinor };
}
