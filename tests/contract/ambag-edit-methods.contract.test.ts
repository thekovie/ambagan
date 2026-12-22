// Golden contract for Slice 1 of docs/plans/app-feel-and-ambag-editing.md; see docs/contracts/ambag-edit-and-methods.md.
// Domain scenarios run on in-memory SQLite; routes and actions run in-process with only Next's edges mocked.
import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  // getEnv() validates once, so the environment is set before anything imports it.
  const dir = `${process.env.TMPDIR ?? "/tmp"}/ambag-contract-assets-${process.pid}`;
  Object.assign(process.env, {
    AUTH_SECRET: "contract-ambag-edit-secret-0123456789abcdef",
    APP_URL: "http://localhost:3300",
    ADMIN_EMAIL: "admin@e2e.test",
    NODE_ENV: "test",
    ASSETS_DIR: dir,
  });
  return { db: null as unknown, session: null as { id: string; role?: string; isActive?: boolean } | null, adminSession: null as { id: string } | null, ip: "10.9.0.1", assets: dir };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", async (original) => ({ ...(await original<object>()), getDb: () => h.db }));
vi.mock("@/server/auth/session", () => ({
  getSessionUser: async () => h.session,
  requireAdmin: async () => {
    if (!h.adminSession) throw new Error("UNAUTHORIZED");
    return h.adminSession;
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": h.ip }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  unstable_rethrow: (e: unknown) => {
    if (e instanceof Error && e.message.startsWith("REDIRECT:")) throw e;
  },
}));
vi.mock("@/server/email/worker", () => ({ kickEmailQueue: () => {} }));

import { placeholderEmail } from "@/lib/guest";
import { saveImage } from "@/server/assets/store";
import { claimEditLock, createBill, EDIT_LOCK_MS, ensureOneOffPlan, releaseEditLock, updateBill } from "@/server/bills";
import { markOverdue } from "@/server/billing/statements";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { parsePaymentFormData } from "@/server/payments/form-data";
import { deletePaymentMethod, listMethodsForStatement } from "@/server/payments/methods";
import { submitPayment } from "@/server/payments/submit";
import { shareToken } from "@/server/share/token";
import { createSubscription, updateSubscription } from "@/server/subscriptions/service";
import { createTestDb } from "../helpers/db";

const { GET: memberStatus } = await import("@/app/api/statements/[id]/edit-status/route");
const { GET: shareStatus } = await import("@/app/api/s/[token]/edit-status/route");
const { GET: shareQr } = await import("@/app/api/s/[token]/qr/[methodId]/route");
const { GET: memberQr } = await import("@/app/api/payment-methods/[id]/qr/route");
const actions = await import("@/app/admin/ambag/[id]/edit/actions");

const DEADLINE_MS = 15_000;
/** Races an async call against a deadline whose error names the scenario, so a hang fails fast and readably. */
const within = <T>(scenario: string, work: Promise<T>): Promise<T> =>
  Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`DEADLINE ${DEADLINE_MS}ms: ${scenario}`)), DEADLINE_MS))]);

const NOW = new Date("2026-10-05T04:00:00Z");
const MIN = 60_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);
const billId = "bill-contract-0001";
/** A due date well ahead of the real clock, for scenarios that run on real time (actions, routes). */
const FUTURE = new Date(Date.now() + 90 * 24 * 60 * MIN).toISOString().slice(0, 10);

let db: Db;
let admin: typeof s.users.$inferSelect;
let admin2: typeof s.users.$inferSelect;
let ana: typeof s.users.$inferSelect;
let ben: typeof s.users.$inferSelect;
let cy: typeof s.users.$inferSelect;
let gus: typeof s.users.$inferSelect;
let gcash: typeof s.paymentMethods.$inferSelect;
let maya: typeof s.paymentMethods.$inferSelect;
let bpi: typeof s.paymentMethods.$inferSelect;
let old: typeof s.paymentMethods.$inferSelect;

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
const makeBill = (over: Record<string, unknown> = {}) => {
  const r = createBill(db, { billId, title: "Dinner", note: "", dueDate: "2026-10-20", split: split([admin.id, ana.id, ben.id]), actorId: admin.id, now: NOW, ...over });
  if (!r.ok) throw new Error(`makeBill: ${JSON.stringify(r)}`);
};
const bill = () => db.select().from(s.bills).where(eq(s.bills.id, billId)).get()!;
const stmts = () => db.select().from(s.statements).where(eq(s.statements.billId, billId)).all();
const stmt = (userId: string) => db.select().from(s.statements).where(and(eq(s.statements.billId, billId), eq(s.statements.userId, userId))).get()!;
const emails = (type?: string) => db.select().from(s.emailLogs).all().filter((e) => !type || e.type === type);
const audits = () => db.select().from(s.auditLogs).all().filter((a) => a.entityType === "bill");
const payments = () => db.select().from(s.payments).all();

let refN = 0;
const pay = (statementId: string, userId: string, over: Record<string, unknown> = {}, now = NOW) =>
  submitPayment(db, {
    userId,
    now,
    input: { statementId, destinationMethodId: gcash.id, sendingApp: "Maya", amountMinor: 30000, transactionRef: `REF-CONTRACT-${++refN}`, transactionDate: NOW, notes: null, ...over } as never,
  });

const addUser = (email: string, name: string, role: "ADMIN" | "MEMBER" = "MEMBER") => db.insert(s.users).values({ email, name, role }).returning().get();
const addMethod = (label: string, extra: Partial<typeof s.paymentMethods.$inferInsert> = {}) =>
  db.insert(s.paymentMethods).values({ kind: "OTHER" as never, label, accountName: "K", accountNumber: "9", isActive: true, ...extra }).returning().get();

const planInput = (over: Record<string, unknown> = {}) =>
  ({ name: "Spotify", refPrefix: "SPOT", feeMinor: 5000, issueDay: 1, dueDay: 10, paymentInstructions: null, isActive: true, penaltyMinor: 0, penaltyEveryDays: 1, penaltyCapMinor: null, ...over }) as never;
const planStatement = (planId: string, userId: string) =>
  db
    .insert(s.statements)
    .values({ reference: `SPOT-${++refN}`, userId, subscriptionId: planId, period: "2026-10", subscriptionName: "Spotify", amountMinor: 5000, outstandingMinor: 5000, currency: "PHP", issuedAt: NOW, dueAt: at(5 * 24 * 60 * MIN) })
    .returning()
    .get();

beforeEach(() => {
  db = createTestDb();
  h.db = db;
  h.session = null;
  h.adminSession = null;
  refN = 0;
  admin = addUser("admin@example.com", "Admin", "ADMIN");
  admin2 = addUser("admin2@example.com", "Admin Two", "ADMIN");
  ana = addUser("ana@example.com", "Ana");
  ben = addUser("ben@example.com", "Ben");
  cy = addUser("cy@example.com", "Cy");
  gus = db.insert(s.users).values({ email: "temp@guests.invalid", name: "Gus", isGuest: true }).returning().get();
  gus = db.update(s.users).set({ email: placeholderEmail(gus.id) }).where(eq(s.users.id, gus.id)).returning().get();
  gcash = addMethod("GCash", { sortOrder: 0 });
  maya = addMethod("Maya", { sortOrder: 1 });
  bpi = addMethod("BPI", { sortOrder: 2 });
  old = addMethod("Old bank", { sortOrder: 3, isActive: false });
});

afterAll(() => fs.rmSync(path.resolve(h.assets), { recursive: true, force: true }));

// ---------------------------------------------------------------------------------------------------------------
describe("updateBill (domain)", () => {
  beforeEach(() => makeBill());

  it("U-01 edit changes shares, bumps revision, updates statements, writes an audit row", () => {
    const auditsBefore = audits().length;
    const r = updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(stmt(ana.id)).toMatchObject({ amountMinor: 40000, outstandingMinor: 40000, status: "UNPAID" });
    expect(stmt(ben.id)).toMatchObject({ amountMinor: 40000, outstandingMinor: 40000 });
    expect(bill().revision).toBe(1);
    expect(bill().totalMinor).toBe(120000);
    expect(audits().length).toBeGreaterThan(auditsBefore);
  });

  it("U-02 refused once anyone reported a payment: names who, nothing changes (rows, revision, emails)", () => {
    expect(pay(stmt(ana.id).id, ana.id).ok).toBe(true);
    const before = { stmts: stmts(), rev: bill().revision, mails: emails().length };
    expect(updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }))).toMatchObject({ ok: false, error: "PAYMENT_ARRIVED", name: "Ana" });
    expect(stmts()).toEqual(before.stmts);
    expect(bill().revision).toBe(before.rev);
    expect(emails().length).toBe(before.mails);
  });

  it("U-03 refused when a statement is PAID, even if the edit is about someone else", () => {
    db.update(s.statements).set({ status: "PAID" }).where(eq(s.statements.id, stmt(ben.id).id)).run();
    expect(updateBill(db, edit({ title: "Renamed" }))).toMatchObject({ ok: false, error: "PAYMENT_ARRIVED", name: "Ben" });
    expect(bill().title).toBe("Dinner");
  });

  it("U-04 a CANCELLED statement does not block further edits", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id]) }));
    expect(stmt(ben.id).status).toBe("CANCELLED");
    expect(updateBill(db, edit({ expectedRevision: 1, title: "Dinner 2", split: split([admin.id, ana.id]) }))).toMatchObject({ ok: true });
  });

  it("U-05 a cancelled bill is refused", () => {
    db.update(s.bills).set({ cancelledAt: NOW }).where(eq(s.bills.id, billId)).run();
    expect(updateBill(db, edit())).toMatchObject({ ok: false, error: "BILL_CANCELLED" });
  });

  it("U-06 unknown bill NOT_FOUND; a member and a deactivated admin FORBIDDEN; nothing changes", () => {
    expect(updateBill(db, edit({ billId: "no-such-bill-123" }))).toMatchObject({ ok: false, error: "NOT_FOUND" });
    expect(updateBill(db, edit({ actorId: ana.id, title: "Hacked" }))).toMatchObject({ ok: false, error: "FORBIDDEN" });
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, admin2.id)).run();
    expect(updateBill(db, edit({ actorId: admin2.id, title: "Hacked" }))).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(bill().title).toBe("Dinner");
    expect(bill().revision).toBe(0);
  });

  it("U-07 removing a person cancels their statement with reason 'Removed from this ambag' and emails nobody about it", () => {
    const before = emails().length;
    updateBill(db, edit({ split: split([admin.id, ana.id]) }));
    expect(stmt(ben.id)).toMatchObject({ status: "CANCELLED", cancelReason: "Removed from this ambag" });
    expect(stmt(ana.id).amountMinor).toBe(45000);
    expect(emails().slice(before).some((e) => e.toEmail === "ben@example.com")).toBe(false);
  });

  it("U-08 adding a person creates their statement and sends the new-ambag email (SOA_GENERATED)", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id, cy.id]) }));
    expect(stmt(cy.id)).toMatchObject({ amountMinor: 22500, status: "UNPAID" });
    expect(emails("SOA_GENERATED").some((e) => e.toEmail === "cy@example.com")).toBe(true);
  });

  it("U-09 re-adding a removed person reactivates the SAME row (id, reference, link), clears cancel fields, sends new-ambag email", () => {
    const first = stmt(ben.id);
    updateBill(db, edit({ split: split([admin.id, ana.id]) }));
    expect(updateBill(db, edit({ expectedRevision: 1, split: split([admin.id, ana.id, ben.id]) })).ok).toBe(true);
    const rows = db.select().from(s.statements).where(eq(s.statements.userId, ben.id)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first.id, reference: first.reference, linkVersion: first.linkVersion, status: "UNPAID", cancelledAt: null, cancelReason: null, amountMinor: 30000, outstandingMinor: 30000 });
    expect(emails("SOA_GENERATED").filter((e) => e.toEmail === "ben@example.com" && e.statementId === first.id).length).toBeGreaterThanOrEqual(1);
  });

  it("U-10 wrong expectedRevision is STALE_REVISION and changes nothing", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    const before = { stmts: stmts(), b: bill(), mails: emails().length };
    expect(updateBill(db, edit({ expectedRevision: 0, title: "Other tab", split: split([admin.id, ana.id, ben.id], 150000) }))).toMatchObject({ ok: false, error: "STALE_REVISION" });
    expect(updateBill(db, edit({ expectedRevision: 7, title: "Other tab" }))).toMatchObject({ ok: false, error: "STALE_REVISION" });
    expect(stmts()).toEqual(before.stmts);
    expect(bill()).toEqual(before.b);
    expect(emails().length).toBe(before.mails);
  });

  it("U-11 double submit of the same state is ok (no second bump, no second email)", () => {
    const input = edit({ split: split([admin.id, ana.id, ben.id], 120000) });
    expect(updateBill(db, input)).toMatchObject({ ok: true });
    const mails = emails().length;
    expect(updateBill(db, input)).toMatchObject({ ok: true });
    expect(bill().revision).toBe(1);
    expect(emails().length).toBe(mails);
  });

  it("U-12 past due date: unchanged accepted later; newly chosen past date is DUE_IN_PAST; a future one is fine", () => {
    const later = new Date("2026-10-25T04:00:00Z");
    expect(updateBill(db, edit({ now: later, title: "Late edit" }))).toMatchObject({ ok: true });
    expect(updateBill(db, edit({ now: later, expectedRevision: 1, title: "Late edit", dueDate: "2026-10-22" }))).toMatchObject({ ok: false, error: "DUE_IN_PAST" });
    expect(updateBill(db, edit({ now: later, expectedRevision: 1, title: "Late edit", dueDate: "2026-11-02" }))).toMatchObject({ ok: true });
  });

  it("U-13 due date moved later flips OVERDUE to UNPAID and emails BILL_UPDATED; a title-only edit keeps OVERDUE", () => {
    const later = new Date("2026-10-25T04:00:00Z");
    markOverdue(db, later);
    expect(stmt(ana.id).status).toBe("OVERDUE");
    updateBill(db, edit({ now: later, title: "Dinner!" }));
    expect(stmt(ana.id).status).toBe("OVERDUE");
    updateBill(db, edit({ now: later, expectedRevision: 1, title: "Dinner!", dueDate: "2026-11-30" }));
    expect(stmt(ana.id).status).toBe("UNPAID");
    expect(stmt(ben.id).status).toBe("UNPAID");
    expect(stmt(ana.id).dueAt.getTime()).toBe(bill().dueAt.getTime());
    expect(emails("BILL_UPDATED").map((e) => e.toEmail).sort()).toEqual(["ana@example.com", "ben@example.com"]);
  });

  it("U-14 BILL_UPDATED goes only to people whose share or due date changed", () => {
    const forRevision = (rev: number) => emails("BILL_UPDATED").filter((e) => e.dedupeKey.includes(`:${rev}:`));
    const four = split([admin.id, ana.id, ben.id, cy.id]);
    updateBill(db, edit({ split: four }));
    expect(forRevision(1).map((e) => e.toEmail).sort()).toEqual(["ana@example.com", "ben@example.com"]);
    updateBill(db, edit({ expectedRevision: 1, title: "Dinner!", split: four }));
    expect(forRevision(2)).toHaveLength(0);
    updateBill(db, edit({ expectedRevision: 2, title: "Dinner!", dueDate: "2026-10-30", split: four }));
    expect(forRevision(3).map((e) => e.toEmail).sort()).toEqual(["ana@example.com", "ben@example.com", "cy@example.com"]);
    const before = emails().length;
    updateBill(db, edit({ expectedRevision: 3, title: "Dinner!", dueDate: "2026-10-30", split: split([admin.id, ana.id, ben.id]) }));
    expect(emails().slice(before).some((e) => e.toEmail === "cy@example.com")).toBe(false);
  });

  it("U-15 BILL_UPDATED email is attached to the statement and carries the new share and a pay link", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    const mail = emails("BILL_UPDATED").find((e) => e.toEmail === "ana@example.com")!;
    expect(mail.statementId).toBe(stmt(ana.id).id);
    expect(mail.payload).toMatch(/400/);
    expect(mail.payload).toMatch(/\/statements\/|\/pay\/|\/s\//);
  });

  it("U-16 no email ever goes to a placeholder guest address (added, changed, removed, re-added)", () => {
    const withGus = (total: number) => split([admin.id, ana.id, ben.id, gus.id], total);
    updateBill(db, edit({ split: withGus(90000) }));
    expect(stmt(gus.id).status).toBe("UNPAID");
    updateBill(db, edit({ expectedRevision: 1, split: withGus(120000) }));
    updateBill(db, edit({ expectedRevision: 2, split: split([admin.id, ana.id, ben.id], 120000) }));
    updateBill(db, edit({ expectedRevision: 3, split: withGus(120000) }));
    expect(emails().filter((e) => e.toEmail.endsWith("@guests.invalid"))).toHaveLength(0);
    expect(emails().some((e) => e.toEmail === "ana@example.com")).toBe(true);
  });

  it("U-17 rounding stable: a title-only edit leaves odd centavos exactly where they were", () => {
    const four = (total: number) => split([admin.id, ana.id, ben.id, cy.id], total);
    updateBill(db, edit({ split: four(100001) }));
    const amounts = () => stmts().map((x) => [x.userId, x.amountMinor]).sort();
    const before = amounts();
    const result = bill().splitResult;
    updateBill(db, edit({ expectedRevision: 1, title: "Renamed", split: four(100001) }));
    expect(amounts()).toEqual(before);
    expect(bill().splitResult).toEqual(result);
  });

  it("U-18 field validation: blank/long title, long note, bad dates, unknown person, nobody to collect from, bad split", () => {
    const before = { b: bill(), st: stmts() };
    expect(updateBill(db, edit({ title: "   " }))).toMatchObject({ ok: false, error: "TITLE_REQUIRED" });
    expect(updateBill(db, edit({ title: "x".repeat(81) }))).toMatchObject({ ok: false, error: "TITLE_TOO_LONG" });
    expect(updateBill(db, edit({ note: "x".repeat(501) }))).toMatchObject({ ok: false, error: "NOTE_TOO_LONG" });
    expect(updateBill(db, edit({ dueDate: "2026-02-31" }))).toMatchObject({ ok: false });
    expect(updateBill(db, edit({ dueDate: "" }))).toMatchObject({ ok: false });
    expect(updateBill(db, edit({ dueDate: "2026-10-01" }))).toMatchObject({ ok: false, error: "DUE_IN_PAST" });
    expect(updateBill(db, edit({ split: split([admin.id, "ghost-user"]) }))).toMatchObject({ ok: false });
    expect(updateBill(db, edit({ split: split([admin.id]) }))).toMatchObject({ ok: false, error: "NOBODY_TO_COLLECT_FROM" });
    expect(updateBill(db, edit({ split: { v: 1, method: "EQUAL", totalMinor: -5, participants: [admin.id, ana.id] } }))).toMatchObject({ ok: false, error: "SPLIT_INVALID" });
    expect(updateBill(db, edit({ split: "not an object" }))).toMatchObject({ ok: false });
    expect(bill()).toEqual(before.b);
    expect(stmts()).toEqual(before.st);
  });

  it("U-19 a deactivated person newly added is refused; one already on the bill who was deactivated since stays", () => {
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, cy.id)).run();
    expect(updateBill(db, edit({ split: split([admin.id, ana.id, ben.id, cy.id]) }))).toMatchObject({ ok: false, error: "UNKNOWN_PARTICIPANT" });
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, ben.id)).run();
    expect(updateBill(db, edit({ title: "Still with Ben" }))).toMatchObject({ ok: true });
    expect(stmt(ben.id).status).toBe("UNPAID");
  });

  it("U-20 race order: edit first => the old form's payment is STATEMENT_CHANGED; payment first => the edit is PAYMENT_ARRIVED", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    expect(pay(stmt(ana.id).id, ana.id, { expectedRevision: 0 })).toMatchObject({ ok: false, error: "STATEMENT_CHANGED", outstandingMinor: 40000, revision: 1 });
    expect(payments()).toHaveLength(0);
    expect(pay(stmt(ana.id).id, ana.id, { expectedRevision: 1, amountMinor: 40000 }).ok).toBe(true);
    expect(updateBill(db, edit({ expectedRevision: 1, title: "Too late" }))).toMatchObject({ ok: false, error: "PAYMENT_ARRIVED", name: "Ana" });
  });

  it("U-21 a save clears the editor's own lock; another admin's live lock refuses the save, an expired one does not", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(updateBill(db, edit({ actorId: admin2.id, title: "Sneaky" }))).toMatchObject({ ok: false, error: "LOCKED_BY_OTHER" });
    expect(bill().title).toBe("Dinner");
    expect(updateBill(db, edit({ now: at(EDIT_LOCK_MS + MIN), actorId: admin2.id, title: "After expiry" }))).toMatchObject({ ok: true });
    claimEditLock(db, { billId, actorId: admin.id, now: at(EDIT_LOCK_MS + 2 * MIN) });
    expect(updateBill(db, edit({ expectedRevision: 1, now: at(EDIT_LOCK_MS + 2 * MIN), title: "Mine" }))).toMatchObject({ ok: true });
    expect(bill().editingUntil).toBeNull();
    expect(bill().editingBy).toBeNull();
  });

  it("U-22 save still works when the editor's own lock expired while the tab was hidden", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(updateBill(db, edit({ now: at(EDIT_LOCK_MS + 10 * MIN), title: "Saved late" }))).toMatchObject({ ok: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("edit lock (domain)", () => {
  beforeEach(() => makeBill());

  it("L-01 claim sets editing_by and editing_until = now + 5 min and returns the revision", () => {
    expect(EDIT_LOCK_MS).toBe(5 * MIN);
    expect(claimEditLock(db, { billId, actorId: admin.id, now: NOW })).toEqual({ ok: true, revision: 0 });
    expect(bill().editingBy).toBe(admin.id);
    expect(bill().editingUntil!.getTime()).toBe(NOW.getTime() + 5 * MIN);
  });

  it("L-02 heartbeat (claiming again) extends the expiry; a claim after an edit returns the new revision", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(claimEditLock(db, { billId, actorId: admin.id, now: at(60_000) })).toMatchObject({ ok: true });
    expect(bill().editingUntil!.getTime()).toBe(at(60_000).getTime() + 5 * MIN);
    updateBill(db, edit({ title: "Bump", now: at(61_000) }));
    expect(claimEditLock(db, { billId, actorId: admin.id, now: at(62_000) })).toEqual({ ok: true, revision: 1 });
  });

  it("L-03 another admin is refused LOCKED_BY_OTHER naming the holder (lock unchanged); after expiry they can take it", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(claimEditLock(db, { billId, actorId: admin2.id, now: at(4 * MIN + 59_000) })).toMatchObject({ ok: false, error: "LOCKED_BY_OTHER", name: "Admin" });
    expect(bill().editingBy).toBe(admin.id);
    expect(claimEditLock(db, { billId, actorId: admin2.id, now: at(5 * MIN + 1_000) })).toMatchObject({ ok: true });
    expect(bill().editingBy).toBe(admin2.id);
  });

  it("L-04 claim refused when a payment exists (PAYMENT_ARRIVED with name); no lock is taken", () => {
    pay(stmt(ana.id).id, ana.id);
    expect(claimEditLock(db, { billId, actorId: admin.id, now: at(MIN) })).toMatchObject({ ok: false, error: "PAYMENT_ARRIVED", name: "Ana" });
    expect(bill().editingBy).toBeNull();
    expect(bill().editingUntil).toBeNull();
  });

  it("L-05 release clears it for the holder only; releasing with no lock is harmless", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    releaseEditLock(db, { billId, actorId: admin2.id });
    expect(bill().editingBy).toBe(admin.id);
    releaseEditLock(db, { billId, actorId: admin.id });
    expect(bill().editingBy).toBeNull();
    expect(bill().editingUntil).toBeNull();
    expect(() => releaseEditLock(db, { billId, actorId: admin.id })).not.toThrow();
    expect(claimEditLock(db, { billId, actorId: admin2.id, now: NOW })).toMatchObject({ ok: true });
  });

  it("L-06 non-admin FORBIDDEN, unknown bill NOT_FOUND, cancelled bill BILL_CANCELLED; none writes a lock", () => {
    expect(claimEditLock(db, { billId, actorId: ana.id, now: NOW })).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(claimEditLock(db, { billId: "no-such-bill-123", actorId: admin.id, now: NOW })).toMatchObject({ ok: false, error: "NOT_FOUND" });
    db.update(s.bills).set({ cancelledAt: NOW }).where(eq(s.bills.id, billId)).run();
    expect(claimEditLock(db, { billId, actorId: admin.id, now: NOW })).toMatchObject({ ok: false, error: "BILL_CANCELLED" });
    expect(bill().editingBy).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("submitPayment (domain)", () => {
  beforeEach(() => makeBill());

  it("S-01 BEING_EDITED while a lock is live: for a member, and for an admin paying their own share; no payment row", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id, admin2.id]) }));
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(pay(stmt(ana.id).id, ana.id, { expectedRevision: 1 }, at(MIN))).toMatchObject({ ok: false, error: "BEING_EDITED" });
    expect(pay(stmt(admin2.id).id, admin2.id, { expectedRevision: 1 }, at(MIN))).toMatchObject({ ok: false, error: "BEING_EDITED" });
    releaseEditLock(db, { billId, actorId: admin.id });
    claimEditLock(db, { billId, actorId: admin2.id, now: NOW });
    expect(pay(stmt(admin2.id).id, admin2.id, { expectedRevision: 1 }, at(MIN))).toMatchObject({ ok: false, error: "BEING_EDITED" });
    expect(payments()).toHaveLength(0);
    expect(stmt(ana.id).status).toBe("UNPAID");
  });

  it("S-02 allowed again after the lock expires, and after it is released", () => {
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(pay(stmt(ana.id).id, ana.id, {}, at(EDIT_LOCK_MS + 1000)).ok).toBe(true);
    claimEditLock(db, { billId, actorId: admin2.id, now: at(EDIT_LOCK_MS + 2000) });
    releaseEditLock(db, { billId, actorId: admin2.id });
    expect(pay(stmt(ben.id).id, ben.id, {}, at(EDIT_LOCK_MS + 3000)).ok).toBe(true);
  });

  it("S-03 STATEMENT_CHANGED carries fresh outstandingMinor and revision on a stale expectedRevision; nothing is written", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    expect(pay(stmt(ana.id).id, ana.id, { expectedRevision: 0 })).toEqual({ ok: false, error: "STATEMENT_CHANGED", outstandingMinor: 40000, revision: 1 });
    expect(payments()).toHaveLength(0);
    expect(stmt(ana.id).status).toBe("UNPAID");
  });

  it("S-04 matching expectedRevision is accepted; missing (undefined or null) means no check, even after edits", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    expect(pay(stmt(ana.id).id, ana.id, { expectedRevision: 1, amountMinor: 40000 }).ok).toBe(true);
    expect(pay(stmt(ben.id).id, ben.id, { expectedRevision: undefined }).ok).toBe(true);
    makeSecondBill();
    expect(pay(stmt2(ana.id).id, ana.id, { expectedRevision: null }).ok).toBe(true);
  });

  it("S-05 check order: NOT_FOUND, NOT_PAYABLE, BEING_EDITED, STATEMENT_CHANGED, destination", () => {
    updateBill(db, edit({ split: split([admin.id, ana.id, ben.id], 120000) }));
    const a = stmt(ana.id).id;
    expect(pay(a, ben.id)).toMatchObject({ ok: false, error: "NOT_FOUND" });
    expect(pay("no-such-statement", ana.id)).toMatchObject({ ok: false, error: "NOT_FOUND" });
    expect(pay(a, ana.id, { expectedRevision: 0, destinationMethodId: "nope" })).toMatchObject({ ok: false, error: "STATEMENT_CHANGED" });
    claimEditLock(db, { billId, actorId: admin.id, now: NOW });
    expect(pay(a, ana.id, { expectedRevision: 0 }, at(MIN))).toMatchObject({ ok: false, error: "BEING_EDITED" });
    db.update(s.statements).set({ status: "PAID" }).where(eq(s.statements.id, a)).run();
    expect(pay(a, ana.id, {}, at(MIN))).toMatchObject({ ok: false, error: "NOT_PAYABLE" });
  });

  it("S-06 INVALID_DESTINATION: outside the bill's list, inactive, unknown, empty; no payment row; allowed one works", () => {
    db.update(s.bills).set({ allowedMethodIds: JSON.stringify([gcash.id, old.id]) }).where(eq(s.bills.id, billId)).run();
    const a = stmt(ana.id).id;
    for (const dest of [maya.id, old.id, "nope", ""]) {
      expect(pay(a, ana.id, { destinationMethodId: dest })).toMatchObject({ ok: false, error: "INVALID_DESTINATION" });
    }
    expect(payments()).toHaveLength(0);
    expect(pay(a, ana.id, { destinationMethodId: gcash.id }).ok).toBe(true);
  });

  it("S-07 NULL list: every active method accepted, an inactive one refused", () => {
    expect(pay(stmt(ana.id).id, ana.id, { destinationMethodId: bpi.id }).ok).toBe(true);
    expect(pay(stmt(ben.id).id, ben.id, { destinationMethodId: old.id })).toMatchObject({ ok: false, error: "INVALID_DESTINATION" });
  });

  it("S-08 ambag statements use the BILL's list, never the hidden ONE_OFF plan's", () => {
    const plan = ensureOneOffPlan(db);
    db.update(s.subscriptions).set({ allowedMethodIds: JSON.stringify([maya.id]) }).where(eq(s.subscriptions.id, plan.id)).run();
    expect(pay(stmt(ana.id).id, ana.id, { destinationMethodId: gcash.id }).ok).toBe(true);
    db.update(s.bills).set({ allowedMethodIds: JSON.stringify([gcash.id]) }).where(eq(s.bills.id, billId)).run();
    expect(pay(stmt(ben.id).id, ben.id, { destinationMethodId: maya.id })).toMatchObject({ ok: false, error: "INVALID_DESTINATION" });
  });

  it("S-09 subscription statements use their plan's list; no lock or revision check applies to them", () => {
    const plan = createSubscription(db, planInput({ methodIds: [gcash.id] }), admin.id);
    if (!plan.ok) throw new Error("plan");
    const st = planStatement(plan.subscription.id, cy.id);
    expect(pay(st.id, cy.id, { destinationMethodId: maya.id, amountMinor: 5000 })).toMatchObject({ ok: false, error: "INVALID_DESTINATION" });
    expect(pay(st.id, cy.id, { destinationMethodId: gcash.id, amountMinor: 5000, expectedRevision: 99 }).ok).toBe(true);
  });

  it("S-10 parsePaymentFormData: integer expectedRevision kept; absent, blank or garbage means no check", () => {
    const form = (rev: string | null) => {
      const f = new FormData();
      f.set("statementId", "st-1");
      f.set("destinationMethodId", gcash.id);
      f.set("sendingAppChoice", "GCash");
      f.set("amountPesos", "300");
      f.set("transactionRef", "REF123456");
      f.set("transactionDate", "2026-10-05T10:00");
      if (rev !== null) f.set("expectedRevision", rev);
      return parsePaymentFormData(f);
    };
    const rev = (r: ReturnType<typeof form>) => (r.ok ? (r.value.expectedRevision ?? null) : "INVALID");
    expect(rev(form("3"))).toBe(3);
    expect(rev(form("0"))).toBe(0);
    expect(rev(form(""))).toBeNull();
    expect(rev(form("abc"))).toBeNull();
    expect(rev(form("1.5"))).toBeNull();
  });

  it("S-11 parsePaymentFormData: a form that omits expectedRevision entirely means no check (not revision 0)", () => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ statementId: "st-1", destinationMethodId: gcash.id, sendingAppChoice: "GCash", amountPesos: "300", transactionRef: "REF123456", transactionDate: "2026-10-05T10:00" })) f.set(k, v);
    const r = parsePaymentFormData(f);
    expect(r.ok && (r.value.expectedRevision ?? null)).toBeNull();
  });
});

const SECOND_ID = "bill-contract-0002";
function makeSecondBill() {
  const r = createBill(db, { billId: SECOND_ID, title: "Lunch", dueDate: "2026-10-22", split: split([admin.id, ana.id], 60000), actorId: admin.id, now: NOW });
  if (!r.ok) throw new Error("second bill");
  updateBill(db, { ...edit({ billId: SECOND_ID, title: "Lunch", dueDate: "2026-10-22", split: split([admin.id, ana.id], 80000) }) });
}
const stmt2 = (userId: string) => db.select().from(s.statements).where(and(eq(s.statements.billId, SECOND_ID), eq(s.statements.userId, userId))).get()!;

// ---------------------------------------------------------------------------------------------------------------
describe("allowed methods (domain)", () => {
  const ids = (list: { id: string }[]) => list.map((m) => m.id);

  it("M-01 NULL list = every active method ordered by sortOrder; a method added later is included", () => {
    makeBill();
    expect(ids(listMethodsForStatement(db, stmt(ana.id)))).toEqual([gcash.id, maya.id, bpi.id]);
    const late = addMethod("Late", { sortOrder: 9 });
    expect(ids(listMethodsForStatement(db, stmt(ana.id)))).toEqual([gcash.id, maya.id, bpi.id, late.id]);
  });

  it("M-02 ticking every active method stores NULL (create and update); a subset stays fixed", () => {
    makeBill({ allowedMethodIds: [gcash.id, maya.id, bpi.id] });
    expect(bill().allowedMethodIds).toBeNull();
    expect(updateBill(db, edit({ allowedMethodIds: [maya.id, bpi.id] }))).toMatchObject({ ok: true });
    expect(JSON.parse(bill().allowedMethodIds!)).toEqual([maya.id, bpi.id]);
    const late = addMethod("Late", { sortOrder: 9 });
    expect(ids(listMethodsForStatement(db, stmt(ana.id)))).toEqual([maya.id, bpi.id]);
    expect(updateBill(db, edit({ expectedRevision: 1, allowedMethodIds: [gcash.id, maya.id, bpi.id, late.id, old.id] }))).toMatchObject({ ok: true });
    expect(bill().allowedMethodIds).toBeNull();
  });

  it("M-03 an update with allowedMethodIds omitted leaves the saved list as is", () => {
    makeBill({ allowedMethodIds: [gcash.id] });
    expect(updateBill(db, edit({ title: "Renamed" }))).toMatchObject({ ok: true });
    expect(JSON.parse(bill().allowedMethodIds!)).toEqual([gcash.id]);
  });

  it("M-04 inactive and deleted ids in a stored list are ignored", () => {
    makeBill({ allowedMethodIds: [gcash.id, maya.id] });
    db.update(s.paymentMethods).set({ isActive: false }).where(eq(s.paymentMethods.id, maya.id)).run();
    expect(ids(listMethodsForStatement(db, stmt(ana.id)))).toEqual([gcash.id]);
    expect(deletePaymentMethod(db, gcash.id, admin.id)).toMatchObject({ ok: true });
    expect(listMethodsForStatement(db, stmt(ana.id))).toEqual([]);
    db.update(s.paymentMethods).set({ isActive: true }).where(eq(s.paymentMethods.id, maya.id)).run();
    expect(ids(listMethodsForStatement(db, stmt(ana.id)))).toEqual([maya.id]);
  });

  it("M-05 saving a bill with zero active methods ticked is NO_METHOD (create writes nothing, update changes nothing)", () => {
    const bads = [[], [old.id], ["ghost"]];
    for (const bad of bads) {
      expect(createBill(db, { billId: "bill-zero-0001", title: "T", dueDate: "2026-10-20", split: split([admin.id, ana.id]), allowedMethodIds: bad, actorId: admin.id, now: NOW })).toMatchObject({ ok: false, error: "NO_METHOD" });
    }
    expect(db.select().from(s.bills).all()).toHaveLength(0);
    expect(db.select().from(s.statements).all()).toHaveLength(0);
    makeBill();
    for (const bad of bads) expect(updateBill(db, edit({ allowedMethodIds: bad, title: "Changed" }))).toMatchObject({ ok: false, error: "NO_METHOD" });
    expect(bill().title).toBe("Dinner");
    expect(bill().revision).toBe(0);
  });

  it("M-06 with no active methods at all, creating an ambag is refused", () => {
    db.update(s.paymentMethods).set({ isActive: false }).run();
    expect(createBill(db, { billId: "bill-none-0001", title: "T", dueDate: "2026-10-20", split: split([admin.id, ana.id]), actorId: admin.id, now: NOW })).toMatchObject({ ok: false, error: "NO_METHOD" });
  });

  it("M-07 a subset with a ghost or inactive id mixed in keeps only real active ones", () => {
    makeBill({ allowedMethodIds: [gcash.id, "ghost", old.id] });
    expect(JSON.parse(bill().allowedMethodIds!)).toEqual([gcash.id]);
  });

  it("M-08 plans: no list = NULL; all ticked = NULL; subset fixed; zero active = NO_METHOD and nothing written", () => {
    const a = createSubscription(db, planInput({ name: "A", refPrefix: "AAAA" }), admin.id);
    const b = createSubscription(db, planInput({ name: "B", refPrefix: "BBBB", methodIds: [gcash.id, maya.id, bpi.id] }), admin.id);
    const c = createSubscription(db, planInput({ name: "C", refPrefix: "CCCC", methodIds: [maya.id] }), admin.id);
    if (!a.ok || !b.ok || !c.ok) throw new Error("plans");
    expect(a.subscription.allowedMethodIds).toBeNull();
    expect(b.subscription.allowedMethodIds).toBeNull();
    expect(JSON.parse(c.subscription.allowedMethodIds!)).toEqual([maya.id]);
    const before = db.select().from(s.subscriptions).all().length;
    for (const bad of [[], [old.id]]) {
      expect(createSubscription(db, planInput({ name: "D", refPrefix: "DDDD", methodIds: bad }), admin.id)).toMatchObject({ ok: false, error: "NO_METHOD" });
      expect(updateSubscription(db, c.subscription.id, planInput({ name: "C", methodIds: bad }), admin.id)).toMatchObject({ ok: false, error: "NO_METHOD" });
    }
    expect(db.select().from(s.subscriptions).all()).toHaveLength(before);
    expect(JSON.parse(db.select().from(s.subscriptions).where(eq(s.subscriptions.id, c.subscription.id)).get()!.allowedMethodIds!)).toEqual([maya.id]);
  });

  it("M-09 updating a plan: omitted list unchanged; all ticked resets to NULL; the hidden ONE_OFF plan cannot be edited", () => {
    const c = createSubscription(db, planInput({ name: "C", refPrefix: "CCCC", methodIds: [maya.id] }), admin.id);
    if (!c.ok) throw new Error("plan");
    const plan = () => db.select().from(s.subscriptions).where(eq(s.subscriptions.id, c.subscription.id)).get()!;
    expect(updateSubscription(db, c.subscription.id, planInput({ name: "C2" }), admin.id)).toEqual({ ok: true });
    expect(JSON.parse(plan().allowedMethodIds!)).toEqual([maya.id]);
    expect(updateSubscription(db, c.subscription.id, planInput({ name: "C2", methodIds: [gcash.id, maya.id, bpi.id] }), admin.id)).toEqual({ ok: true });
    expect(plan().allowedMethodIds).toBeNull();
    const oneOff = ensureOneOffPlan(db);
    expect(updateSubscription(db, oneOff.id, planInput({ methodIds: [gcash.id] }), admin.id)).toMatchObject({ ok: false });
    expect(db.select().from(s.subscriptions).where(eq(s.subscriptions.id, oneOff.id)).get()!.allowedMethodIds).toBeNull();
  });

  it("M-10 monthly statements read their plan's list and see a later change at once; creating an ambag never writes the ONE_OFF plan's list", () => {
    const c = createSubscription(db, planInput({ methodIds: [gcash.id] }), admin.id);
    if (!c.ok) throw new Error("plan");
    const st = planStatement(c.subscription.id, cy.id);
    expect(ids(listMethodsForStatement(db, st))).toEqual([gcash.id]);
    updateSubscription(db, c.subscription.id, planInput({ methodIds: [maya.id, bpi.id] }), admin.id);
    expect(ids(listMethodsForStatement(db, st))).toEqual([maya.id, bpi.id]);
    makeBill({ allowedMethodIds: [bpi.id] });
    expect(ensureOneOffPlan(db).allowedMethodIds).toBeNull();
  });

  it("M-11 past payments to a later-disallowed method stay readable (joins on destination only)", () => {
    makeBill();
    expect(pay(stmt(ana.id).id, ana.id, { destinationMethodId: gcash.id }).ok).toBe(true);
    db.update(s.paymentMethods).set({ isActive: false }).where(eq(s.paymentMethods.id, gcash.id)).run();
    const row = db.select().from(s.payments).get()!;
    expect(db.select().from(s.paymentMethods).where(eq(s.paymentMethods.id, row.destinationMethodId!)).get()?.label).toBe("GCash");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("GET /api/statements/[id]/edit-status and GET /api/s/[token]/edit-status", () => {
  const call = (get: unknown, key: string) => (get as (r: Request, c: unknown) => Promise<Response>)(new Request("http://x"), { params: Promise.resolve({ id: key, token: key }) });
  const KEYS = ["amountMinor", "by", "locked", "revision"];
  const token = (id: string) => shareToken(db.select().from(s.statements).where(eq(s.statements.id, id)).get()!);
  beforeEach(() => makeBill({ now: new Date(), dueDate: FUTURE }));

  it("R-01 member route: signed out is 401 with no data; header private, no-store", async () => {
    const res = await within("R-01", call(memberStatus, stmt(ana.id).id));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.text()).not.toMatch(/amountMinor|30000/);
  });

  it("R-02 member route: owner gets exactly {locked, by, revision, amountMinor}; header private, no-store", async () => {
    h.session = { id: ana.id, role: "MEMBER", isActive: true };
    const res = await within("R-02", call(memberStatus, stmt(ana.id).id));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(KEYS);
    expect(body).toEqual({ locked: false, by: null, revision: 0, amountMinor: 30000 });
  });

  it("R-03 member route: another user's statement and a nonexistent one look identical (no leak); a non-owner admin gets 404 too", async () => {
    h.session = { id: ben.id, role: "MEMBER", isActive: true };
    const other = await within("R-03a", call(memberStatus, stmt(ana.id).id));
    const none = await within("R-03b", call(memberStatus, "00000000-0000-4000-8000-000000000000"));
    expect([other.status, none.status]).toEqual([404, 404]);
    expect(await other.text()).toBe(await none.text());
    expect(other.headers.get("cache-control")).toBe("private, no-store");
    h.session = { id: admin.id, role: "ADMIN", isActive: true };
    expect((await within("R-03c", call(memberStatus, stmt(ana.id).id))).status).toBe(404);
  });

  it("R-04 member route: live lock shows locked + holder name; expired shows unlocked; revision and amount follow an edit", async () => {
    h.session = { id: ana.id, role: "MEMBER", isActive: true };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const t0 = new Date();
      claimEditLock(db, { billId, actorId: admin.id, now: t0 });
      let body = await (await within("R-04a", call(memberStatus, stmt(ana.id).id))).json();
      expect(body).toEqual({ locked: true, by: "Admin", revision: 0, amountMinor: 30000 });
      vi.setSystemTime(new Date(t0.getTime() + EDIT_LOCK_MS + 1000));
      body = await (await within("R-04b", call(memberStatus, stmt(ana.id).id))).json();
      expect(body).toMatchObject({ locked: false, by: null });
      updateBill(db, edit({ now: new Date(), dueDate: FUTURE, split: split([admin.id, ana.id, ben.id], 120000) }));
      body = await (await within("R-04c", call(memberStatus, stmt(ana.id).id))).json();
      expect(body).toEqual({ locked: false, by: null, revision: 1, amountMinor: 40000 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("R-05 member route: a monthly statement is never locked, revision 0", async () => {
    const plan = createSubscription(db, planInput(), admin.id);
    if (!plan.ok) throw new Error("plan");
    const st = planStatement(plan.subscription.id, cy.id);
    h.session = { id: cy.id, role: "MEMBER", isActive: true };
    expect(await (await within("R-05", call(memberStatus, st.id))).json()).toEqual({ locked: false, by: null, revision: 0, amountMinor: 5000 });
  });

  it("R-06 share route: a good token gets the status body; header private, no-store", async () => {
    const res = await within("R-06", call(shareStatus, token(stmt(ana.id).id)));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(KEYS);
    expect(body).toEqual({ locked: false, by: null, revision: 0, amountMinor: 30000 });
  });

  it("R-07 share route: garbage, forged, swapped-signature and replaced-link tokens are refused 404 with no data", async () => {
    h.ip = "10.9.1.1";
    const good = token(stmt(ana.id).id);
    const [id, v, sig] = good.split(".");
    const swapped = `${id}.${v}.${token(stmt(ben.id).id).split(".")[2]}`;
    for (const bad of ["garbage", "", `${id}.${v}.${"A".repeat(43)}`, swapped, `${id}.2.${sig}`]) {
      const res = await within("R-07", call(shareStatus, bad));
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await res.text()).not.toMatch(/amountMinor/);
    }
    db.update(s.statements).set({ linkVersion: 2 }).where(eq(s.statements.id, stmt(ana.id).id)).run();
    expect((await within("R-07b", call(shareStatus, good))).status).toBe(404);
  });

  it("R-08 share route: a live lock reports locked + name and the person's own revision and amount", async () => {
    updateBill(db, edit({ now: new Date(), dueDate: FUTURE, split: split([admin.id, ana.id, ben.id], 120000) }));
    claimEditLock(db, { billId, actorId: admin.id, now: new Date() });
    expect(await (await within("R-08", call(shareStatus, token(stmt(ana.id).id)))).json()).toEqual({ locked: true, by: "Admin", revision: 1, amountMinor: 40000 });
  });

  it("R-09 share route: a removed (cancelled) person's link never shows someone else's numbers", async () => {
    updateBill(db, edit({ now: new Date(), dueDate: FUTURE, split: split([admin.id, ana.id]) }));
    const res = await within("R-09", call(shareStatus, token(stmt(ben.id).id)));
    if (res.status === 200) expect((await res.json()).amountMinor).not.toBe(stmt(ana.id).outstandingMinor);
    else expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("QR routes", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const call = (get: unknown, params: Record<string, string>) => (get as (r: Request, c: unknown) => Promise<Response>)(new Request("http://x/qr"), { params: Promise.resolve(params) });
  const token = (id: string) => shareToken(db.select().from(s.statements).where(eq(s.statements.id, id)).get()!);
  const withQr = (id: string) => {
    const saved = saveImage(h.assets, PNG);
    if (!saved.ok) throw new Error("qr");
    db.update(s.paymentMethods).set({ qrFile: saved.file, qrMime: saved.mime }).where(eq(s.paymentMethods.id, id)).run();
  };

  beforeEach(() => {
    withQr(gcash.id);
    withQr(maya.id);
    h.ip = "10.9.2.1";
  });

  it("Q-01 share QR: an allowed method with a QR is served (200, image, private no-store)", async () => {
    makeBill({ allowedMethodIds: [gcash.id] });
    const res = await within("Q-01", call(shareQr, { token: token(stmt(ana.id).id), methodId: gcash.id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("Q-02 share QR: a method NOT in this ambag's list is refused (404) though active and with a QR", async () => {
    makeBill({ allowedMethodIds: [gcash.id] });
    expect((await within("Q-02", call(shareQr, { token: token(stmt(ana.id).id), methodId: maya.id }))).status).toBe(404);
  });

  it("Q-03 share QR: an inactive method, an unknown method and a method without a QR are refused (404)", async () => {
    makeBill();
    db.update(s.paymentMethods).set({ isActive: false }).where(eq(s.paymentMethods.id, maya.id)).run();
    const t = token(stmt(ana.id).id);
    for (const methodId of [maya.id, "ghost", bpi.id]) expect((await within("Q-03", call(shareQr, { token: t, methodId }))).status).toBe(404);
  });

  it("Q-04 share QR: a bad token is refused (404) and serves no image", async () => {
    makeBill();
    const res = await within("Q-04", call(shareQr, { token: "garbage", methodId: gcash.id }));
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).not.toBe("image/png");
  });

  it("Q-05 share QR: with a NULL list every active method with a QR is served", async () => {
    makeBill();
    const t = token(stmt(ana.id).id);
    expect((await within("Q-05a", call(shareQr, { token: t, methodId: gcash.id }))).status).toBe(200);
    expect((await within("Q-05b", call(shareQr, { token: t, methodId: maya.id }))).status).toBe(200);
  });

  it("Q-06 member QR route (no statement) stays active-only: an active method outside the ambag's list is still served to a signed-in member; signed out 401; inactive 404", async () => {
    makeBill({ allowedMethodIds: [bpi.id] });
    expect((await within("Q-06a", call(memberQr, { id: gcash.id }))).status).toBe(401);
    h.session = { id: ana.id, role: "MEMBER", isActive: true };
    expect((await within("Q-06b", call(memberQr, { id: gcash.id }))).status).toBe(200);
    db.update(s.paymentMethods).set({ isActive: false }).where(eq(s.paymentMethods.id, gcash.id)).run();
    expect((await within("Q-06c", call(memberQr, { id: gcash.id }))).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("edit server actions (updateBillAction, claimEditLockAction, releaseEditLockAction)", () => {
  const form = (over: Record<string, string | undefined> = {}) => {
    const f = new FormData();
    const base: Record<string, string | undefined> = {
      billId,
      title: "Dinner",
      note: "",
      dueDate: FUTURE,
      split: JSON.stringify(split([admin.id, ana.id, ben.id], 120000)),
      expectedRevision: "0",
      ...over,
    };
    for (const [k, v] of Object.entries(base)) if (v !== undefined) f.set(k, v);
    return f;
  };
  const run = async (name: string, f: FormData): Promise<Record<string, unknown>> => {
    try {
      return (await within(name, actions.updateBillAction({}, f))) as Record<string, unknown>;
    } catch (e) {
      return { thrown: (e as Error).message };
    }
  };
  const bigger = (total: number) => JSON.stringify(split([admin.id, ana.id, ben.id], total));

  beforeEach(() => {
    h.adminSession = { id: admin.id };
    makeBill({ now: new Date(), dueDate: FUTURE });
  });

  it("A-01 success redirects to /admin/ambag/<id>?updated=1 and the edit is stored", async () => {
    expect(await run("A-01", form())).toEqual({ thrown: `REDIRECT:/admin/ambag/${billId}?updated=1` });
    expect(bill().revision).toBe(1);
    expect(stmt(ana.id).amountMinor).toBe(40000);
  });

  it("A-02 a non-admin cannot save: the guard rejects, nothing changes", async () => {
    h.adminSession = null;
    const r = await run("A-02", form());
    expect(r).toHaveProperty("thrown");
    expect(String(r.thrown)).not.toMatch(/^REDIRECT/);
    expect(bill().revision).toBe(0);
  });

  it("A-03 payment arrived: state kept, plain message naming who", async () => {
    pay(stmt(ana.id).id, ana.id, {}, new Date());
    expect(await run("A-03", form())).toEqual({ error: "Ana just reported a payment, so this can't be changed now." });
    expect(bill().revision).toBe(0);
  });

  it("A-04 a stale, blank, missing or non-numeric expectedRevision never saves over a newer revision", async () => {
    updateBill(db, edit({ now: new Date(), dueDate: FUTURE, split: split([admin.id, ana.id, ben.id], 120000) }));
    expect(await run("A-04a", form({ expectedRevision: "0", split: bigger(150000) }))).toHaveProperty("error");
    for (const bad of [undefined, "", "abc", "-1"]) {
      expect(await run("A-04b", form({ expectedRevision: bad, split: bigger(150000) }))).toHaveProperty("error");
    }
    expect(bill().totalMinor).toBe(120000);
  });

  it("A-05 malformed split JSON returns an error (no throw into error.tsx); nothing changes", async () => {
    const r = await run("A-05", form({ split: "{not json" }));
    expect(r).toHaveProperty("error");
    expect(r).not.toHaveProperty("thrown");
    expect(bill().revision).toBe(0);
  });

  it("A-06 unknown bill id and blank title return errors, not exceptions", async () => {
    expect(await run("A-06a", form({ billId: "no-such-bill-123" }))).toHaveProperty("error");
    expect(await run("A-06b", form({ title: "  " }))).toHaveProperty("error");
    expect(bill().revision).toBe(0);
  });

  it("A-07 the method picker: zero ticked is an error; a subset is stored", async () => {
    expect(await run("A-07a", form({ methods: JSON.stringify([]) }))).toHaveProperty("error");
    expect(bill().revision).toBe(0);
    expect(String((await run("A-07b", form({ methods: JSON.stringify([maya.id]) }))).thrown)).toMatch(/^REDIRECT/);
    expect(JSON.parse(bill().allowedMethodIds!)).toEqual([maya.id]);
  });

  it("A-08 claimEditLockAction: ok with revision; another admin gets a message naming the holder; non-admin rejected; payment blocks", async () => {
    expect(await within("A-08a", actions.claimEditLockAction(billId))).toEqual({ ok: true, revision: 0 });
    h.adminSession = { id: admin2.id };
    expect(await within("A-08b", actions.claimEditLockAction(billId))).toMatchObject({ ok: false, message: expect.stringContaining("Admin") });
    h.adminSession = null;
    await expect(within("A-08c", actions.claimEditLockAction(billId))).rejects.toThrow();
    h.adminSession = { id: admin.id };
    releaseEditLock(db, { billId, actorId: admin.id });
    pay(stmt(ana.id).id, ana.id, {}, new Date());
    expect(await within("A-08d", actions.claimEditLockAction(billId))).toMatchObject({ ok: false, message: expect.stringContaining("Ana") });
  });

  it("A-09 releaseEditLockAction frees the holder's lock and rejects non-admins", async () => {
    await within("A-09a", actions.claimEditLockAction(billId));
    expect(bill().editingBy).toBe(admin.id);
    await within("A-09b", actions.releaseEditLockAction(billId));
    expect(bill().editingBy).toBeNull();
    h.adminSession = null;
    await expect(within("A-09c", actions.releaseEditLockAction(billId))).rejects.toThrow();
  });
});
