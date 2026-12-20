import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { claimEditLock, createBill, editStatusFor, EDIT_LOCK_MS, releaseEditLock, updateBill } from "@/server/bills";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { placeholderEmail } from "@/lib/guest";
import { parsePaymentForm } from "@/server/payments/form";
import { submitPayment } from "@/server/payments/submit";
import { createTestDb } from "./helpers/db";

let db: Db;
let admin: typeof s.users.$inferSelect;
let other: typeof s.users.$inferSelect;
let ana: typeof s.users.$inferSelect;
let ben: typeof s.users.$inferSelect;
let cy: typeof s.users.$inferSelect;
let gcash: typeof s.paymentMethods.$inferSelect;
let maya: typeof s.paymentMethods.$inferSelect;

const NOW = new Date("2026-10-05T04:00:00Z");
const billId = crypto.randomUUID();

const split = (ids: string[], totalMinor = 90000) => ({ v: 1, method: "EQUAL", totalMinor, participants: ids });
const edit = (over: Record<string, unknown> = {}) => ({
  billId,
  title: "Dinner",
  note: "",
  dueDate: "2026-10-20",
  split: split([admin.id, ana.id, ben.id]),
  expectedRevision: 0,
  actorId: admin.id,
  now: NOW,
  ...over,
});
const makeBill = () => {
  const r = createBill(db, { billId, title: "Dinner", note: "", dueDate: "2026-10-20", split: split([admin.id, ana.id, ben.id]), actorId: admin.id, now: NOW });
  if (!r.ok) throw new Error(JSON.stringify(r));
};
const stmt = (userId: string) => db.select().from(s.statements).where(eq(s.statements.userId, userId)).get()!;
const emails = (type: string) => db.select().from(s.emailLogs).where(eq(s.emailLogs.type, type as never)).all();

beforeEach(() => {
  db = createTestDb();
  const add = (email: string, name: string, role: "ADMIN" | "MEMBER" = "MEMBER") => db.insert(s.users).values({ email, name, role }).returning().get();
  admin = add("admin@example.com", "Admin", "ADMIN");
  other = add("admin2@example.com", "Admin Two", "ADMIN");
  ana = add("ana@example.com", "Ana");
  ben = add("ben@example.com", "Ben");
  cy = add("cy@example.com", "Cy");
  gcash = db.insert(s.paymentMethods).values({ kind: "GCASH", label: "GCash", accountName: "K", accountNumber: "1", isActive: true }).returning().get();
  maya = db.insert(s.paymentMethods).values({ kind: "MAYA", label: "Maya", accountName: "K", accountNumber: "2", isActive: true, sortOrder: 1 }).returning().get();
  makeBill();
});

describe("updateBill", () => {
  it("changes shares, bumps the revision and emails only people whose amount changed", () => {
    const r = updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(stmt(ana.id)).toMatchObject({ amountMinor: 40000, outstandingMinor: 40000 });
    expect(db.select().from(s.bills).get()?.revision).toBe(1);
    expect(emails("BILL_UPDATED").map((e) => e.toEmail).sort()).toEqual(["ana@example.com", "ben@example.com"]);
  });

  it("does not email someone whose share and due date are unchanged", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id, cy.id], 90000) }));
    // ana and ben drop from 30000 to 22500: changed. cy is new.
    expect(emails("SOA_GENERATED").some((e) => e.toEmail === "cy@example.com")).toBe(true);
    const r = updateBill(db, edit({ title: "Dinner!", expectedRevision: 1, split: split([admin.id, ana.id, ben.id, cy.id], 90000) }));
    expect(r).toMatchObject({ ok: true });
    expect(emails("BILL_UPDATED").filter((e) => JSON.parse(e.dedupeKey.split(":")[2] ?? "0") === 2)).toHaveLength(0);
  });

  it("is refused once someone reported a payment", () => {
    const st = stmt(ana.id);
    const parsed = parsePaymentForm({ statementId: st.id, destinationMethodId: gcash.id, sendingApp: "Maya", amountPesos: "300", transactionRef: "REF1234", transactionDate: "2026-10-05T10:00", notes: "" }, NOW);
    if (!parsed.ok) throw new Error("form");
    submitPayment(db, { userId: ana.id, input: parsed.value, now: NOW });
    expect(updateBill(db, edit({ split: split([admin.id, ana.id], 1000) }))).toMatchObject({ ok: false, error: "PAYMENT_ARRIVED", name: "Ana" });
  });

  it("removes a person (cancelling their statement) and reactivates them when put back", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id]) }));
    expect(stmt(ben.id).status).toBe("CANCELLED");
    const r = updateBill(db, edit({ expectedRevision: 1, split: split([admin.id, ana.id, ben.id]) }));
    expect(r.ok).toBe(true);
    const rows = db.select().from(s.statements).where(eq(s.statements.userId, ben.id)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "UNPAID", cancelledAt: null, cancelReason: null });
  });

  it("keeps odd centavos where they were (same seed)", () => {
    const before = db.select().from(s.bills).get()!.splitResult;
    updateBill(db, edit({ title: "Dinner 2", expectedRevision: 0 }));
    expect(db.select().from(s.bills).get()!.splitResult).toEqual(before);
  });

  it("refuses a cancelled ambag", () => {
    db.update(s.bills).set({ cancelledAt: NOW }).run();
    expect(updateBill(db, edit())).toMatchObject({ ok: false, error: "BILL_CANCELLED" });
  });

  it("accepts a past due date only when it is unchanged", () => {
    const later = new Date("2026-10-25T04:00:00Z");
    expect(updateBill(db, edit({ now: later, title: "x" }))).toMatchObject({ ok: true });
    expect(updateBill(db, edit({ now: later, expectedRevision: 1, dueDate: "2026-10-21" }))).toMatchObject({ ok: false, error: "DUE_IN_PAST" });
  });

  it("moves OVERDUE back to UNPAID when the due date moves later", () => {
    const later = new Date("2026-10-22T04:00:00Z");
    db.update(s.statements).set({ status: "OVERDUE" }).where(eq(s.statements.userId, ana.id)).run();
    updateBill(db, edit({ now: later, dueDate: "2026-11-30" }));
    expect(stmt(ana.id).status).toBe("UNPAID");
  });

  it("treats a double submit as done, and a stale form as stale", () => {
    updateBill(db, edit({ title: "New" }));
    expect(updateBill(db, edit({ title: "New" }))).toMatchObject({ ok: true, changed: false });
    expect(db.select().from(s.bills).get()?.revision).toBe(1);
    expect(updateBill(db, edit({ title: "Newer" }))).toMatchObject({ ok: false, error: "STALE_REVISION" });
  });

  it("needs at least one active method when methods are given", () => {
    expect(updateBill(db, edit({ allowedMethodIds: [] }))).toMatchObject({ ok: false, error: "NO_METHOD" });
    expect(updateBill(db, edit({ allowedMethodIds: [gcash.id] }))).toMatchObject({ ok: true });
    expect(db.select().from(s.bills).get()?.allowedMethodIds).toBe(JSON.stringify([gcash.id]));
  });

  it("queues no email for a guest with a placeholder address", () => {
    const guest = db.insert(s.users).values({ email: placeholderEmail("g1"), name: "Gus", isGuest: true }).returning().get();
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id, guest.id]) }));
    expect(emails("SOA_GENERATED").some((e) => e.toEmail === guest.email)).toBe(false);
  });
});

describe("edit lock", () => {
  it("claims, renews, expires and refuses another admin while live", () => {
    expect(claimEditLock(db, { billId, actorId: admin.id, now: NOW })).toMatchObject({ ok: true });
    expect(claimEditLock(db, { billId, actorId: other.id, now: NOW })).toMatchObject({ ok: false, error: "LOCKED_BY_OTHER" });
    const mid = new Date(NOW.getTime() + 60_000);
    expect(claimEditLock(db, { billId, actorId: admin.id, now: mid })).toMatchObject({ ok: true });
    expect(claimEditLock(db, { billId, actorId: other.id, now: new Date(mid.getTime() + EDIT_LOCK_MS - 1000) })).toMatchObject({ ok: false });
    expect(claimEditLock(db, { billId, actorId: other.id, now: new Date(mid.getTime() + EDIT_LOCK_MS + 1) })).toMatchObject({ ok: true });
  });

  it("is released on request, and shown to members", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(editStatusFor(db, stmt(ana.id), NOW)).toMatchObject({ locked: true, by: "Admin", revision: 0 });
    releaseEditLock(db, { billId, actorId: admin.id });
    expect(editStatusFor(db, stmt(ana.id), NOW).locked).toBe(false);
  });

  it("stops a payment report while live, and allows it after expiry or on a changed amount refusal", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    const st = stmt(ana.id);
    const input = (rev?: number) => {
      const p = parsePaymentForm({ statementId: st.id, destinationMethodId: gcash.id, sendingApp: "Maya", amountPesos: "300", transactionRef: "REF1234", transactionDate: "2026-10-05T10:00", notes: "" }, NOW);
      if (!p.ok) throw new Error("form");
      return { ...p.value, expectedRevision: rev };
    };
    expect(submitPayment(db, { userId: ana.id, input: input(0), now: NOW })).toMatchObject({ ok: false, error: "BEING_EDITED" });
    const after = new Date(NOW.getTime() + EDIT_LOCK_MS + 1000);
    expect(submitPayment(db, { userId: ana.id, input: input(5), now: after })).toMatchObject({ ok: false, error: "STATEMENT_CHANGED", revision: 0 });
    expect(submitPayment(db, { userId: ana.id, input: input(0), now: after })).toMatchObject({ ok: true });
  });

  it("refuses submitting to a method the ambag does not allow", () => {
    updateBill(db, edit({ allowedMethodIds: [gcash.id] }));
    const p = parsePaymentForm({ statementId: stmt(ana.id).id, destinationMethodId: maya.id, sendingApp: "Maya", amountPesos: "300", transactionRef: "REF1234", transactionDate: "2026-10-05T10:00", notes: "" }, NOW);
    if (!p.ok) throw new Error("form");
    expect(submitPayment(db, { userId: ana.id, input: p.value, now: NOW })).toMatchObject({ ok: false });
  });
});
