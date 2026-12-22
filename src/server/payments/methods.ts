import { cleanFreeText } from "@/lib/names";
import { asc, eq, max } from "drizzle-orm";
import { recordAudit } from "@/server/audit";
import { notifyPaymentDetailsChanged } from "@/server/email/notify";
import type { Db } from "@/server/db/client";
import { bills, paymentMethods, payments, subscriptions } from "@/server/db/schema";

export type PaymentMethod = typeof paymentMethods.$inferSelect;

const asDb = (tx: unknown) => tx as Db;

// Labels and instructions reach email subjects ("payment details changed"), so hidden characters are removed like anywhere else.
const clean = (value: string | null | undefined): string | null => (value ? cleanFreeText(value) : "") || null;

/** Adds an empty, switched-off method for the admin to fill in. Names are compared ignoring case so the member picker never shows two of the same. */
export function addPaymentMethod(db: Db, label: string, actorId: string): { ok: true; id: string } | { ok: false; error: "NO_NAME" | "DUPLICATE" } {
  const name = clean(label);
  if (!name) return { ok: false, error: "NO_NAME" };
  return db.transaction((tx) => {
    const t = asDb(tx);
    const taken = t.select({ label: paymentMethods.label }).from(paymentMethods).all();
    if (taken.some((m) => m.label.toLowerCase() === name.toLowerCase())) return { ok: false, error: "DUPLICATE" } as const;
    const last = t.select({ n: max(paymentMethods.sortOrder) }).from(paymentMethods).get()?.n ?? 0;
    const created = t.insert(paymentMethods).values({ label: name, isActive: false, sortOrder: last + 1 }).returning().get();
    recordAudit(t, { actorId, action: "payment_method.added", entityType: "payment_method", entityId: created.id });
    return { ok: true, id: created.id } as const;
  });
}

/** Ids of methods that past payments point to: those can only be switched off, never deleted. */
export function usedMethodIds(db: Db): Set<string> {
  return new Set(db.selectDistinct({ id: payments.destinationMethodId }).from(payments).all().flatMap((row) => (row.id ? [row.id] : [])));
}

export type DeleteMethodResult =
  /** `previous` is the QR image file no longer referenced: the caller deletes it after this commit. */
  | { ok: true; previous: string | null }
  | { ok: false; error: "NOT_FOUND" | "IN_USE" };

export function deletePaymentMethod(db: Db, id: string, actorId: string): DeleteMethodResult {
  return db.transaction((tx): DeleteMethodResult => {
    const t = asDb(tx);
    const current = t.select().from(paymentMethods).where(eq(paymentMethods.id, id)).get();
    if (!current) return { ok: false, error: "NOT_FOUND" };
    if (t.select({ id: payments.id }).from(payments).where(eq(payments.destinationMethodId, id)).limit(1).get()) return { ok: false, error: "IN_USE" };
    t.delete(paymentMethods).where(eq(paymentMethods.id, id)).run();
    recordAudit(t, { actorId, action: "payment_method.deleted", entityType: "payment_method", entityId: id, metadata: { label: current.label } });
    return { ok: true, previous: current.qrFile };
  });
}

export function listPaymentMethods(db: Db, options: { activeOnly?: boolean }): PaymentMethod[] {
  return db
    .select()
    .from(paymentMethods)
    .where(options.activeOnly ? eq(paymentMethods.isActive, true) : undefined)
    .orderBy(asc(paymentMethods.sortOrder))
    .all();
}

/** The active methods an admin can allow for an ambag or plan. */
export const pickableMethods = (db: Db): { id: string; label: string }[] =>
  listPaymentMethods(db, { activeOnly: true }).map(({ id, label }) => ({ id, label }));

/** The stored allowed list: null (or anything unreadable) means every active method. */
export function parseAllowedIds(json: string | null | undefined): string[] | null {
  if (!json) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch {
    return null;
  }
}

/**
 * The accounts one statement may be paid to: the active methods the admin allowed for its ambag (or, for a monthly
 * statement, its plan). A removed or switched-off method drops out. An ambag's statements never read the hidden
 * ONE_OFF plan, whose list stays empty.
 */
export function listMethodsForStatement(db: Db, statement: { billId: string | null; subscriptionId: string }): PaymentMethod[] {
  const raw = statement.billId
    ? db.select({ ids: bills.allowedMethodIds }).from(bills).where(eq(bills.id, statement.billId)).get()?.ids
    : db.select({ ids: subscriptions.allowedMethodIds }).from(subscriptions).where(eq(subscriptions.id, statement.subscriptionId)).get()?.ids;
  const allowed = parseAllowedIds(raw);
  const active = listPaymentMethods(db, { activeOnly: true });
  return allowed ? active.filter((m) => allowed.includes(m.id)) : active;
}

/**
 * What to store for the methods the admin ticked: at least one has to be an active method. Everything active ticked
 * is stored as null, so an account added later is offered too; any smaller choice stays fixed.
 */
export function normalizeAllowedIds(db: Db, ticked?: readonly string[]): { ok: true; value: string | null } | { ok: false } {
  const active = listPaymentMethods(db, { activeOnly: true }).map((m) => m.id);
  // Omitted means every active method, but there still has to be one.
  const picked = ticked ? active.filter((id) => ticked.includes(id)) : active;
  if (picked.length === 0) return { ok: false };
  return { ok: true, value: picked.length === active.length ? null : JSON.stringify(picked) };
}


/** A method members can actually pay to needs a recipient and either an account number or a QR. */
const isPayable = (m: { accountName: string | null; accountNumber: string | null; qrFile: string | null }) =>
  Boolean(m.accountName && (m.accountNumber || m.qrFile));

export interface PaymentMethodInput {
  label: string;
  accountName: string | null;
  accountNumber: string | null;
  instructions: string | null;
  isActive: boolean;
}

/** What to do with the QR image in the same save as the details. */
export type QrChange = { kind: "keep" } | { kind: "remove" } | { kind: "replace"; file: string; mime: string };

export type SaveMethodResult =
  /** `previous` is the image file that is no longer referenced: the caller deletes it after this commit. */
  | { ok: true; previous: string | null }
  | { ok: false; error: "NOT_FOUND" | "INCOMPLETE" };

/**
 * Saves details and QR change in ONE transaction, so an error (for example switching a method on
 * without a recipient) can never leave the image half-swapped. Payability is judged on the
 * state that would result, so uploading a QR and activating in the same save is fine.
 */
export function savePaymentMethod(
  db: Db,
  id: string,
  input: PaymentMethodInput,
  qr: QrChange,
  actorId: string,
): SaveMethodResult {
  return db.transaction((tx): SaveMethodResult => {
    const t = asDb(tx);
    const current = t.select().from(paymentMethods).where(eq(paymentMethods.id, id)).get();
    if (!current) return { ok: false, error: "NOT_FOUND" };

    const nextQr =
      qr.kind === "replace" ? { qrFile: qr.file, qrMime: qr.mime } : qr.kind === "remove" ? { qrFile: null, qrMime: null } : { qrFile: current.qrFile, qrMime: current.qrMime };
    const next = {
      label: clean(input.label) ?? current.label,
      accountName: clean(input.accountName),
      accountNumber: clean(input.accountNumber),
      instructions: clean(input.instructions),
      isActive: input.isActive,
      ...nextQr,
    };
    if (next.isActive && !isPayable(next)) return { ok: false, error: "INCOMPLETE" };

    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((key) => current[key] !== next[key]);
    if (changed.length === 0) return { ok: true, previous: null };
    t.update(paymentMethods).set(next).where(eq(paymentMethods.id, id)).run();
    // Field names only: the audit log never needs the account details themselves.
    recordAudit(t, {
      actorId,
      action: "payment_method.updated",
      entityType: "payment_method",
      entityId: id,
      metadata: { kind: current.kind, changed: changed.filter((key) => key !== "qrMime") },
    });
    // People pay whatever is shown here, so a change to where the money goes (or switching a method on) is announced.
    const labels: string[] = [];
    if (changed.includes("accountName")) labels.push("account holder");
    if (changed.includes("accountNumber")) labels.push("account number");
    if (changed.includes("qrFile")) labels.push("QR code");
    const becameActive = next.isActive && !current.isActive;
    if (next.isActive && (labels.length > 0 || becameActive)) {
      notifyPaymentDetailsChanged(t, {
        method: { id: current.id, label: next.label },
        changed: labels.length > 0 ? labels : ["availability"],
        actorId,
        now: new Date(),
      });
    }
    return { ok: true, previous: current.qrFile && current.qrFile !== next.qrFile ? current.qrFile : null };
  });
}

/** Details only (no QR change). */
export function updatePaymentMethod(db: Db, id: string, input: PaymentMethodInput, actorId: string) {
  const result = savePaymentMethod(db, id, input, { kind: "keep" }, actorId);
  return result.ok ? ({ ok: true } as const) : result;
}

interface Viewer {
  role: "MEMBER" | "ADMIN";
  isActive: boolean;
}

/**
 * Authorisation for serving a QR image: any active signed-in user may fetch an *active* method's QR;
 * a method that is switched off is visible to admins only.
 */
export function getQrForViewer(
  db: Db,
  viewer: Viewer | null,
  id: string,
): { file: string; mime: string; label: string } | null {
  if (!viewer || !viewer.isActive) return null;
  const method = db.select().from(paymentMethods).where(eq(paymentMethods.id, id)).get();
  if (!method?.qrFile || !method.qrMime) return null;
  if (!method.isActive && viewer.role !== "ADMIN") return null;
  return { file: method.qrFile, mime: method.qrMime, label: method.label };
}
