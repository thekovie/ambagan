import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { claimEditLock, createBill, findEditBlocker, getBillDetail, updateBill } from "@/server/bills";
import { cancelBill } from "@/server/bills/cancel";
import { getMemberDashboard } from "@/server/billing/dashboard";
import { dueDateOf, issueDateOf } from "@/server/billing/dates";
import { lateDaysOf, removeLateFee, type ReportedPayment } from "@/server/billing/penalty";
import { cancelStatement, listStatements } from "@/server/billing/statements";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { copyFor, type NotificationPayload, type NotificationType } from "@/server/email/notification-copy";
import { notifyStatementEvent } from "@/server/email/notify";
import { skipReason } from "@/server/email/relevance";
import { listPaymentsForUser } from "@/server/payments/history";
import { recordPayment, waiveRest, type RecordPaymentInput } from "@/server/payments/record";
import { reversePayment } from "@/server/payments/reverse";
import { submitPayment } from "@/server/payments/submit";
import { approvePayment, listPendingPayments, listReviewedPayments } from "@/server/payments/verify";
import { getShareLinkView } from "@/server/share/view";
import { createTestDbWithMethod } from "./helpers/db";

const NOW = new Date("2026-10-05T04:00:00Z"); // before the Oct 10 due day
const AFTER_DUE = new Date("2026-10-20T04:00:00Z");

let db: Db;
let admin: string;
let ana: string;
let ben: string; // a guest
let spotify: string;
let gcash: string;
let seq = 0;

beforeEach(() => {
  db = createTestDbWithMethod();
  const add = (name: string, over: Partial<typeof s.users.$inferInsert> = {}) =>
    db.insert(s.users).values({ email: `${name}@example.com`, name, ...over }).returning().get().id;
  admin = add("admin", { role: "ADMIN" });
  ana = add("ana");
  ben = add("ben", { isGuest: true });
  spotify = db.insert(s.subscriptions).values({ name: "Spotify", refPrefix: "SPOT", feeMinor: 50000 }).returning().get().id;
  gcash = db.select().from(s.paymentMethods).get()!.id;
});

function addStatement(userId = ana, over: Partial<typeof s.statements.$inferInsert> = {}) {
  seq += 1;
  return db
    .insert(s.statements)
    .values({
      reference: `SPOT-202610-P${String(seq).padStart(5, "0")}`,
      userId,
      subscriptionId: spotify,
      period: `p${seq}`,
      subscriptionName: "Spotify",
      amountMinor: 50000,
      outstandingMinor: 50000,
      currency: "PHP",
      issuedAt: issueDateOf("2026-10", 1),
      dueAt: dueDateOf("2026-10", 10),
      status: "UNPAID",
      ...over,
    })
    .returning()
    .get();
}

const statementOf = (id: string) => db.select().from(s.statements).where(eq(s.statements.id, id)).get()!;
const paymentsOf = (id: string) => db.select().from(s.payments).where(eq(s.payments.statementId, id)).all();

const record = (statementId: string, amountMinor: number, over: Partial<RecordPaymentInput> = {}) =>
  recordPayment(db, {
    adminId: admin,
    id: crypto.randomUUID(),
    statementId,
    expectedOutstandingMinor: statementOf(statementId).outstandingMinor,
    amountMinor,
    rest: "OWED",
    reason: "Agreed on it",
    now: NOW,
    ...over,
  });

const waive = (statementId: string, over: Partial<Parameters<typeof waiveRest>[1]> = {}) =>
  waiveRest(db, {
    adminId: admin,
    id: crypto.randomUUID(),
    statementId,
    expectedOutstandingMinor: statementOf(statementId).outstandingMinor,
    reason: "Birthday treat",
    now: NOW,
    ...over,
  });

const undo = (paymentId: string, now = NOW) => reversePayment(db, { paymentId, adminId: admin, reason: "Recorded by mistake", now });

const recorded = (statementId: string, amountMinor: number, over: Partial<RecordPaymentInput> = {}) => {
  const result = record(statementId, amountMinor, over);
  if (!result.ok) throw new Error(result.error);
  return result.payment;
};

function report(statementId: string, amountMinor: number, transactionRef = `REF00000${++seq}`) {
  return submitPayment(db, {
    userId: statementOf(statementId).userId,
    now: NOW,
    input: { statementId, destinationMethodId: gcash, sendingApp: "Maya", amountMinor, transactionRef, transactionDate: NOW, notes: null },
  });
}
const reported = (statementId: string, amountMinor: number) => {
  const result = report(statementId, amountMinor);
  if (!result.ok) throw new Error(result.error);
  return result.payment.id;
};

const emails = (type: NotificationType) => db.select().from(s.emailLogs).where(eq(s.emailLogs.type, type)).all();
const bodyOf = (email: typeof s.emailLogs.$inferSelect) =>
  copyFor(email.type as NotificationType, JSON.parse(email.payload) as NotificationPayload).body.join(" ");
const lastBody = (type: NotificationType) => bodyOf(emails(type).at(-1)!);

function makeBill() {
  const billId = crypto.randomUUID();
  const split = { v: 1 as const, method: "EQUAL" as const, totalMinor: 100000, participants: [ana, ben] };
  expect(createBill(db, { billId, title: "Dinner", dueDate: "2099-01-01", split, actorId: admin }).ok).toBe(true);
  const shareOf = (userId: string) => db.select().from(s.statements).where(eq(s.statements.userId, userId)).all().find((r) => r.billId === billId)!;
  return { billId, split, anaShare: shareOf(ana).id, benShare: shareOf(ben).id };
}

describe("approving a report", () => {
  it("leaves the rest owed, keeping what was reported when the admin corrects the amount", () => {
    const st = addStatement();
    const id = reported(st.id, 50000);
    const result = approvePayment(db, { paymentId: id, adminId: admin, receivedMinor: 30000, rest: "OWED", now: NOW });
    expect(result).toMatchObject({ ok: true, payment: { amountMinor: 30000, reportedMinor: 50000, waivedMinor: 0, adjustmentNote: null } });
    expect(statementOf(st.id)).toMatchObject({ status: "UNPAID", outstandingMinor: 20000 });
    expect(lastBody("PAYMENT_APPROVED")).toContain("₱200.00 is still due");
    expect(approvePayment(db, { paymentId: id, adminId: admin, receivedMinor: 30000, now: NOW })).toMatchObject({ ok: true, changed: false });
    expect(approvePayment(db, { paymentId: id, adminId: admin, receivedMinor: 100, now: NOW })).toEqual({ ok: false, error: "NOT_PENDING" });
  });

  it("waives with a note, and refuses a nonsense amount", () => {
    const st = addStatement();
    const id = reported(st.id, 40000);
    expect(approvePayment(db, { paymentId: id, adminId: admin, receivedMinor: Number.NaN, now: NOW })).toEqual({ ok: false, error: "INVALID_AMOUNT" });
    expect(approvePayment(db, { paymentId: id, adminId: admin, rest: "WAIVE", now: NOW })).toEqual({ ok: false, error: "ADJUSTMENT_TOO_SHORT" });
    approvePayment(db, { paymentId: id, adminId: admin, rest: "WAIVE", adjustmentNote: "Agreed", now: NOW });
    expect(paymentsOf(st.id)[0]).toMatchObject({ amountMinor: 40000, waivedMinor: 10000, reportedMinor: null });
    expect(statementOf(st.id)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expect(lastBody("PAYMENT_APPROVED")).toContain("the remaining ₱100.00 was waived");
  });

  it("shows the pending report apart from the balance", () => {
    const st = addStatement();
    recorded(st.id, 20000);
    const pendingId = reported(st.id, 10000);
    const [row] = listStatements(db, {});
    expect(row).toMatchObject({ receivedMinor: 20000, waivedMinor: 0, pendingMinor: 10000, pendingPaymentId: pendingId, outstandingMinor: 30000 });
    expect(row.payments).toHaveLength(2);
    expect(row.payments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "payment", status: "APPROVED", method: null }),
        expect.objectContaining({ kind: "payment", status: "PENDING", method: "GCash" }),
      ]),
    );
  });
});

describe("recording a payment", () => {
  it("settles an exact amount with no details, for a member and for a guest", () => {
    for (const userId of [ana, ben]) {
      const st = addStatement(userId);
      expect(recorded(st.id, 50000)).toMatchObject({
        userId,
        source: "ADMIN",
        status: "APPROVED",
        destinationMethodId: null,
        sendingApp: null,
        transactionRef: null,
        transactionRefNorm: null,
        transactionDate: null,
        reviewedBy: admin,
        submittedAt: NOW,
        adjustmentNote: null,
      });
      expect(statementOf(st.id)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    }
    expect(lastBody("PAYMENT_APPROVED")).toContain("marked paid");
  });

  it("takes two partials, cash without a reference, then is paid", () => {
    const st = addStatement();
    expect(recorded(st.id, 30000, { method: "CASH", date: "2026-10-01", payerName: "  Carl " })).toMatchObject({
      sendingApp: "Cash",
      destinationMethodId: null,
      payerName: "Carl",
      transactionDate: new Date("2026-10-01T00:00:00+08:00"),
    });
    expect(statementOf(st.id)).toMatchObject({ status: "UNPAID", outstandingMinor: 20000 });
    expect(record(st.id, 20000, { method: gcash })).toMatchObject({ ok: true, outstandingMinor: 0 });
    expect(listStatements(db, {})[0].payments.map((p) => p.method)).toEqual(expect.arrayContaining(["Cash", "GCash"]));
  });

  it("waives the shortfall or accepts more only with a reason", () => {
    const short = addStatement();
    expect(record(short.id, 30000, { rest: undefined })).toEqual({ ok: false, error: "REST_REQUIRED" });
    expect(record(short.id, 30000, { rest: "WAIVE", reason: "" })).toEqual({ ok: false, error: "REASON_REQUIRED" });
    expect(recorded(short.id, 30000, { rest: "WAIVE" })).toMatchObject({ waivedMinor: 20000, adjustmentNote: "Agreed on it" });
    expect(statementOf(short.id).status).toBe("PAID");

    const over = addStatement();
    expect(record(over.id, 60000, { reason: "x".repeat(201) })).toEqual({ ok: false, error: "REASON_TOO_LONG" });
    expect(record(over.id, 60000)).toMatchObject({ ok: true, outstandingMinor: 0 });
  });

  it("records once however often it is sent, and refuses an id used for anything else", () => {
    const st = addStatement();
    const other = addStatement();
    const id = crypto.randomUUID();
    const send = (statementId: string, amountMinor: number) => record(statementId, amountMinor, { id, expectedOutstandingMinor: 50000 });
    expect(send(st.id, 30000)).toMatchObject({ ok: true, changed: true });
    expect(send(st.id, 30000)).toMatchObject({ ok: true, changed: false, outstandingMinor: 20000 });
    expect(send(st.id, 40000)).toEqual({ ok: false, error: "ID_CONFLICT" });
    expect(send(other.id, 30000)).toEqual({ ok: false, error: "ID_CONFLICT" });
    undo(id);
    expect(send(st.id, 30000)).toEqual({ ok: false, error: "ID_CONFLICT" });
    expect(paymentsOf(st.id)).toHaveLength(1);
  });

  it("records a second partial from a panel still showing the old balance only after a fresh id and balance", () => {
    const st = addStatement();
    recorded(st.id, 10000);
    expect(record(st.id, 10000, { expectedOutstandingMinor: 50000 })).toEqual({ ok: false, error: "BALANCE_CHANGED" });
    expect(record(st.id, 10000)).toMatchObject({ ok: true, changed: true, outstandingMinor: 30000 });
  });

  it("refuses what it must", () => {
    const st = addStatement();
    expect(record(st.id, 50000, { adminId: ana })).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(record(st.id, 50000, { id: "1" })).toEqual({ ok: false, error: "INVALID_ID" });
    expect(record(st.id, 50000, { statementId: "nope" })).toEqual({ ok: false, error: "NOT_FOUND" });
    for (const amount of [0, -1, 1.5, Number.NaN, 100_000_001]) expect(record(st.id, amount)).toEqual({ ok: false, error: "INVALID_AMOUNT" });
    expect(record(st.id, 50000, { method: "nope" })).toEqual({ ok: false, error: "INVALID_METHOD" });
    expect(record(st.id, 50000, { date: "2026-10-06" })).toEqual({ ok: false, error: "DATE_IN_FUTURE" });
    for (const date of ["2026-02-30", "yesterday"]) expect(record(st.id, 50000, { date })).toEqual({ ok: false, error: "INVALID_DATE" });
    expect(record(st.id, 50000, { transactionRef: "---" })).toEqual({ ok: false, error: "INVALID_REFERENCE" });
    expect(record(st.id, 50000, { payerName: "x".repeat(81) })).toEqual({ ok: false, error: "PAYER_TOO_LONG" });
    expect(record(st.id, 50000, { notes: "x".repeat(301) })).toEqual({ ok: false, error: "NOTES_TOO_LONG" });
    expect(record(addStatement(ana, { status: "PAID", outstandingMinor: 0 }).id, 1)).toEqual({ ok: false, error: "NOT_OPEN" });
    expect(paymentsOf(st.id)).toEqual([]);

    reported(st.id, 50000);
    expect(record(st.id, 50000)).toEqual({ ok: false, error: "REPORT_WAITING" });

    const { billId, anaShare } = makeBill();
    expect(claimEditLock(db, { billId, actorId: admin, now: NOW }).ok).toBe(true);
    expect(record(anaShare, 50000)).toEqual({ ok: false, error: "BEING_EDITED" });
  });

  it("refuses a reference in use, and frees it once the payment is undone", () => {
    const first = addStatement();
    const second = addStatement();
    const payment = recorded(first.id, 50000, { transactionRef: "GC 1234 5678" });
    expect(record(second.id, 50000, { transactionRef: "gc12345678" })).toEqual({ ok: false, error: "DUPLICATE_REFERENCE" });
    expect(report(second.id, 50000, "GC12345678")).toEqual({ ok: false, error: "DUPLICATE_REFERENCE" });
    undo(payment.id);
    expect(report(second.id, 50000, "GC12345678").ok).toBe(true);
    expect(listPendingPayments(db)[0]).toMatchObject({ referenceSeenDeclined: false, referenceSeenReversed: true });
  });
});

describe("waiving the rest", () => {
  it("forgives what is left as a row of its own, once, with no email", () => {
    const st = addStatement();
    expect(waive(st.id)).toEqual({ ok: false, error: "NOTHING_RECEIVED" });
    recorded(st.id, 30000);
    const sent = emails("PAYMENT_APPROVED").length;
    const id = crypto.randomUUID();
    expect(waive(st.id, { id, reason: " " })).toEqual({ ok: false, error: "REASON_REQUIRED" });
    expect(waive(st.id, { id })).toMatchObject({ ok: true, changed: true, payment: { amountMinor: 0, waivedMinor: 20000 }, outstandingMinor: 0 });
    expect(waive(st.id, { id, expectedOutstandingMinor: 20000 })).toMatchObject({ ok: true, changed: false });
    expect(statementOf(st.id).status).toBe("PAID");
    expect(emails("PAYMENT_APPROVED")).toHaveLength(sent);
    expect(listStatements(db, {})[0]).toMatchObject({ receivedMinor: 30000, waivedMinor: 20000 });
    expect(listStatements(db, {})[0].payments.map((p) => p.kind).sort()).toEqual(["payment", "waiver"]);
    expect(getMemberDashboard(db, ana, NOW).activity.find((a) => a.kind === "payment_waived")?.label).toMatch(/^₱200\.00 waived for /);
  });
});

describe("undoing", () => {
  it("restores the balance, keeps the row, tells the member once, and is overdue after the due day", () => {
    const st = addStatement();
    const first = recorded(st.id, 30000);
    recorded(st.id, 20000);
    expect(undo(first.id, AFTER_DUE)).toMatchObject({ ok: true, changed: true, outstandingMinor: 30000 });
    expect(undo(first.id, AFTER_DUE)).toMatchObject({ ok: true, changed: false });
    expect(statementOf(st.id).status).toBe("OVERDUE");
    expect(paymentsOf(st.id).find((p) => p.id === first.id)).toMatchObject({ status: "REVERSED", reversedBy: admin, reversalReason: "Recorded by mistake" });
    expect(emails("PAYMENT_REVERSED")).toHaveLength(1);
    expect(lastBody("PAYMENT_REVERSED")).toMatch(/reversed your ₱300\.00 payment.*Recorded by mistake.*₱300\.00 is now due/);
    const labels = getMemberDashboard(db, ana, AFTER_DUE).activity.map((a) => a.kind);
    expect(labels).toContain("payment_reversed");
    expect(labels).not.toContain("payment_submitted");
    expect(listReviewedPayments(db, 1)[0]).toMatchObject({ id: first.id, status: "REVERSED" });
  });

  it("takes a waiver with it, and keeps the last payment while a separate waiver stands", () => {
    const together = addStatement();
    undo(recorded(together.id, 30000, { rest: "WAIVE" }).id);
    expect(statementOf(together.id)).toMatchObject({ status: "UNPAID", outstandingMinor: 50000 });

    const st = addStatement();
    const money = recorded(st.id, 30000);
    const waiver = waive(st.id);
    if (!waiver.ok) throw new Error(waiver.error);
    expect(undo(money.id)).toEqual({ ok: false, error: "WAIVER_STANDS" });
    expect(undo(waiver.payment.id)).toMatchObject({ ok: true, outstandingMinor: 20000 });
    expect(emails("PAYMENT_REVERSED")).toHaveLength(2);
    expect(emails("PAYMENT_REVERSED").at(-1)!.subject).toMatch(/^₱200\.00 is due again for /);
    expect(lastBody("PAYMENT_REVERSED")).toMatch(/had waived ₱200\.00 .*Recorded by mistake.*₱200\.00 is now due/);
    expect(undo(money.id)).toMatchObject({ ok: true, outstandingMinor: 50000 });
  });

  it("says nothing about an undone waiver when later money already covers it", () => {
    const st = addStatement();
    const first = recorded(st.id, 30000);
    recorded(st.id, 10000);
    const waiver = waive(st.id);
    if (!waiver.ok) throw new Error(waiver.error);
    undo(first.id);
    recorded(st.id, 40000, { reason: "Sent extra" });
    const sent = emails("PAYMENT_REVERSED").length;
    expect(undo(waiver.payment.id)).toMatchObject({ ok: true, changed: true, outstandingMinor: 0 });
    expect(emails("PAYMENT_REVERSED")).toHaveLength(sent);
  });

  it("refuses what it must", () => {
    const st = addStatement();
    const money = recorded(st.id, 30000);
    expect(reversePayment(db, { paymentId: money.id, adminId: ana, reason: "no reason", now: NOW })).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(undo("../etc")).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(reversePayment(db, { paymentId: money.id, adminId: admin, reason: "x", now: NOW })).toEqual({ ok: false, error: "REASON_REQUIRED" });
    expect(reversePayment(db, { paymentId: money.id, adminId: admin, reason: "x".repeat(301), now: NOW })).toEqual({ ok: false, error: "REASON_TOO_LONG" });
    const pending = reported(st.id, 20000);
    expect(undo(money.id)).toEqual({ ok: false, error: "REPORT_WAITING" });
    expect(undo(pending)).toEqual({ ok: false, error: "NOT_APPROVED" });

    const { billId, anaShare } = makeBill();
    const share = recorded(anaShare, 10000);
    db.update(s.bills).set({ editingBy: admin, editingUntil: new Date(NOW.getTime() + 60000) }).where(eq(s.bills.id, billId)).run();
    expect(undo(share.id)).toEqual({ ok: false, error: "BEING_EDITED" });
  });
});

describe("once money has arrived", () => {
  it("refuses edit, cancel and remove-late-fee until it is undone", () => {
    const { billId, split, anaShare } = makeBill();
    const st = addStatement(ana, { penaltyMinor: 1000 });
    const onBill = recorded(anaShare, 10000);
    const onPlan = recorded(st.id, 10000);
    const edit = () =>
      updateBill(db, { billId, title: "Supper", note: "", dueDate: "2099-01-01", split, expectedRevision: 0, actorId: admin, now: NOW });

    expect(findEditBlocker(db, billId)).toEqual({ name: "ana", paid: true });
    expect(claimEditLock(db, { billId, actorId: admin, now: NOW })).toMatchObject({ ok: false, error: "HAS_MONEY" });
    expect(edit()).toMatchObject({ ok: false, error: "HAS_MONEY" });
    expect(cancelBill(db, { billId, actorId: admin, reason: "Wrong" })).toMatchObject({ ok: false, error: "BLOCKED" });
    expect(cancelStatement(db, { statementId: st.id, actorId: admin, reason: "Wrong" })).toEqual({ ok: false, error: "HAS_MONEY" });
    expect(removeLateFee(db, { statementId: st.id, actorId: admin })).toEqual({ ok: false, error: "HAS_MONEY" });

    undo(onBill.id);
    undo(onPlan.id);
    expect(edit().ok).toBe(true);
    expect(cancelBill(db, { billId, actorId: admin, reason: "Wrong" }).ok).toBe(true);
    expect(removeLateFee(db, { statementId: st.id, actorId: admin })).toEqual({ ok: true });
    expect(cancelStatement(db, { statementId: st.id, actorId: admin, reason: "Wrong" })).toEqual({ ok: true });
  });
});

describe("what members and guests can read", () => {
  it("lists a payment with no method, and never the payer or admin notes", () => {
    const { anaShare } = makeBill();
    recorded(anaShare, 10000, { payerName: "Secret Payer", notes: "Secret note" });
    const history = listPaymentsForUser(db, ana);
    expect(history).toMatchObject([{ source: "ADMIN", destinationLabel: null, transactionRef: null }]);
    const view = getShareLinkView(db, { statement: statementOf(anaShare), user: db.select().from(s.users).where(eq(s.users.id, ana)).get()! }, NOW);
    expect(JSON.stringify([history, view, getMemberDashboard(db, ana, NOW)])).not.toContain("Secret");
    expect(getBillDetail(db, statementOf(anaShare).billId!)!.rows.find((r) => r.id === anaShare)!.payments[0].payerName).toBe("Secret Payer");
  });
});

describe("email about a partly paid statement", () => {
  const remind = (id: string, key: string) =>
    notifyStatementEvent(db, { type: "DUE_TOMORROW", statement: statementOf(id), dedupeKey: key, now: NOW });

  it("names what is left, and drops a queued reminder or confirmation that is no longer true", () => {
    const st = addStatement();
    remind(st.id, "full");
    const full = emails("DUE_TOMORROW")[0];
    expect(bodyOf(full)).toContain("share of ₱500.00");
    expect(skipReason(db, full)).toBeNull();

    const payment = recorded(st.id, 30000);
    expect(skipReason(db, full)).toMatch(/changed/);
    remind(st.id, "partial");
    const partial = emails("DUE_TOMORROW").find((e) => e.dedupeKey === "partial")!;
    expect(bodyOf(partial)).toContain("(₱200.00 left of ₱500.00)");
    expect(skipReason(db, partial)).toBeNull();
    expect(skipReason(db, { ...partial, payload: "not json" })).toBeNull();

    const [confirmation] = emails("PAYMENT_APPROVED");
    expect(skipReason(db, confirmation)).toBeNull();
    undo(payment.id);
    expect(skipReason(db, confirmation)).toMatch(/undone/);
    expect(skipReason(db, { ...confirmation, dedupeKey: `${confirmation.dedupeKey}#resend-1` })).toMatch(/undone/);
  });
});

describe("late days", () => {
  const dueAt = dueDateOf("2026-10", 10);
  const at = (day: number) => new Date(`2026-10-${day}T04:00:00Z`);
  const row = (submitted: number, over: Partial<ReportedPayment> = {}): ReportedPayment => ({
    status: "APPROVED",
    source: "ADMIN",
    submittedAt: at(submitted),
    reviewedAt: at(submitted),
    amountMinor: 50000,
    waivedMinor: 0,
    ...over,
  });
  const late = (status: "UNPAID" | "PAID", payments: ReportedPayment[], now = at(30)) =>
    lateDaysOf({ dueAt, status, now, payments, amountMinor: 50000 });

  it("keeps counting after a partial payment", () => {
    expect(late("UNPAID", [row(12, { amountMinor: 30000 })])).toBe(20);
  });

  it("stops on the date the admin says the money moved, but not a member's claimed date", () => {
    expect(late("PAID", [row(25, { transactionDate: at(13) })])).toBe(3);
    expect(late("PAID", [row(25, { source: "MEMBER", transactionDate: at(13) })])).toBe(15);
  });

  it("forgives the days an undone payment had it reading Paid, and any time spent waiting, only once", () => {
    expect(late("UNPAID", [row(12, { status: "REVERSED", reversedAt: at(22) })])).toBe(10);
    const waited = row(12, { source: "MEMBER", status: "REVERSED", reviewedAt: at(15), reversedAt: at(22) });
    const declinedMeanwhile = row(13, { status: "DECLINED", reviewedAt: at(14) });
    expect(late("UNPAID", [waited, declinedMeanwhile])).toBe(10);
  });
});

describe("balance invariant", () => {
  it("holds after every sequence of approve, record, waive and undo", () => {
    const approved = (id: string) => paymentsOf(id).filter((p) => p.status === "APPROVED");
    const ops: ((id: string) => void)[] = [
      (id) => {
        const r = report(id, 20000);
        if (r.ok) approvePayment(db, { paymentId: r.payment.id, adminId: admin, rest: "OWED", adjustmentNote: "Agreed", now: NOW });
      },
      (id) => void record(id, 30000),
      (id) => void record(id, 10000, { rest: "WAIVE" }),
      (id) => void waive(id),
      (id) => void (approved(id)[0] && undo(approved(id)[0].id)),
      (id) => void (approved(id).at(-1) && undo(approved(id).at(-1)!.id)),
    ];
    const walk = (path: number[]) => {
      const st = addStatement();
      for (const op of path) {
        ops[op](st.id);
        const settled = approved(st.id).reduce((n, p) => n + p.amountMinor + p.waivedMinor, 0);
        const { outstandingMinor, status } = statementOf(st.id);
        expect(outstandingMinor, path.join()).toBe(Math.max(0, 50000 - settled));
        expect(status, path.join()).toBe(outstandingMinor === 0 ? "PAID" : "UNPAID");
      }
    };
    for (let n = 0; n < ops.length ** 4; n++) walk([0, 1, 2, 3].map((i) => Math.floor(n / ops.length ** i) % ops.length));
  }, 120_000);
});
