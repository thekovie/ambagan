// Golden contract for Slice 2: docs/contracts/partial-payments.md. Only Next's edges and the auth cookie reader are mocked.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  Object.assign(process.env, {
    AUTH_SECRET: "contract-partial-payments-secret-0123456789",
    APP_URL: "http://localhost:3300",
    ADMIN_EMAIL: "admin@e2e.test",
    NODE_ENV: "test",
  });
  return { db: null as unknown, user: null as Record<string, unknown> | null, ip: 0 };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", async (original) => ({ ...(await original<object>()), getDb: () => h.db }));
vi.mock("@/server/auth/config", () => ({ auth: async () => (h.user ? { user: h.user } : null) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": `10.8.0.${h.ip}` }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => {
  const thrower = (tag: string) => (to?: string) => {
    throw new Error(`${tag}:${to ?? ""}`);
  };
  return {
    redirect: thrower("REDIRECT"),
    notFound: thrower("NOT_FOUND"),
    unstable_rethrow: (e: unknown) => {
      if (e instanceof Error && /^(REDIRECT|NOT_FOUND):/.test(e.message)) throw e;
    },
  };
});
vi.mock("@/server/email/worker", () => ({ kickEmailQueue: () => {} }));

import { placeholderEmail } from "@/lib/guest";
import { settlementTotals } from "@/lib/settlement";
import { accruePenalties } from "@/server/billing/penalty";
import { dueDateOf } from "@/server/billing/dates";
import { generateStatements } from "@/server/billing/generate";
import { manilaDateKey } from "@/server/billing/period";
import { getMemberDashboard } from "@/server/billing/dashboard";
import { getAdminOverview } from "@/server/billing/overview";
import { listStatements, markOverdue } from "@/server/billing/statements";
import { createBill } from "@/server/bills";
import { getBillDetail, listBills } from "@/server/bills/queries";
import { migrateDb, openDb, type Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { renderNotification } from "@/server/email/notification-email";
import { skipReason } from "@/server/email/relevance";
import { reconcile } from "@/server/jobs/reconcile";
import { erasePersonalData } from "@/server/members/erase";
import { listPaymentsForUser } from "@/server/payments/history";
import { listPendingPayments, listReviewedPayments } from "@/server/payments/verify";
import { shareToken } from "@/server/share/token";
import { getShareLinkView } from "@/server/share/view";
import { createTestDb, foldersUpTo } from "../helpers/db";

const pay = await import("@/app/admin/payments/actions");
const stmtActions = await import("@/app/admin/statements/actions");
const billActions = await import("@/app/admin/ambag/actions");
const editActions = await import("@/app/admin/ambag/[id]/edit/actions");
const memberActions = await import("@/app/(member)/pay/[statementId]/actions");
const shareActions = await import("@/app/s/[token]/actions");

vi.setConfig({ testTimeout: 30_000 });

const DEADLINE_MS = 15_000;
/** Races an awaited call against a deadline that names the scenario. */
const within = <T>(scenario: string, work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`DEADLINE ${DEADLINE_MS}ms: ${scenario}`)), DEADLINE_MS))),
  ]).finally(() => clearTimeout(timer));
};

const NOW = new Date("2026-12-23T04:00:00Z"); // noon in Manila
const DUE = "2027-01-10";
const billId = "bill-contract-s2-01";

type User = typeof s.users.$inferSelect;
let db: Db;
let admin: User, admin2: User, ana: User, ben: User, gus: User, ged: User, dee: User;
let gcash: typeof s.paymentMethods.$inferSelect;

const signIn = (u: User | null, over: Record<string, unknown> = {}) => {
  h.user = u ? { id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, ...over } : null;
};
const addUser = (email: string, name: string, extra: Partial<typeof s.users.$inferInsert> = {}) =>
  db.insert(s.users).values({ email, name, ...extra }).returning().get();
const addGuest = (name: string, email?: string) => {
  const g = addUser(email ?? `tmp-${name}@guests.invalid`, name, { isGuest: true });
  return email ? g : db.update(s.users).set({ email: placeholderEmail(g.id) }).where(eq(s.users.id, g.id)).returning().get();
};

const statements = () => db.select().from(s.statements).all();
const st = (id: string) => db.select().from(s.statements).where(eq(s.statements.id, id)).get()!;
const of = (u: User) => db.select().from(s.statements).where(and(eq(s.statements.billId, billId), eq(s.statements.userId, u.id))).get()!;
const rows = (statementId?: string) => db.select().from(s.payments).all().filter((p) => !statementId || p.statementId === statementId);
const row = (id: string) => db.select().from(s.payments).where(eq(s.payments.id, id)).get()!;
const mails = (type?: string) => db.select().from(s.emailLogs).all().filter((e) => !type || e.type === type);
const audits = () => db.select().from(s.auditLogs).all();
const state = () => ({ statements: statements(), payments: rows(), mails: mails(), audits: audits(), bills: db.select().from(s.bills).all() });
const meta = (a: { metadata: string }) => JSON.parse(a.metadata) as Record<string, unknown>;
/** Some audit entry written since `from` is by the admin and records `balance` as the resulting balance. */
const expectAudit = (from: number, balance?: number, actor = admin) => {
  const added = audits().slice(from);
  expect(added.length, "an audit entry").toBeGreaterThanOrEqual(1);
  expect(added.some((a) => a.actorId === actor.id), "audit names the admin").toBe(true);
  if (balance !== undefined) {
    expect(
      added.some((a) => Object.entries(meta(a)).some(([k, v]) => /outstanding|balance|stilldue/i.test(k) && v === balance)),
      `audit metadata carries the resulting balance ${balance}: ${added.map((a) => a.metadata).join(" ")}`,
    ).toBe(true);
  }
};
const render = async (email: ReturnType<typeof mails>[number]) =>
  renderNotification(email.type as never, JSON.parse(email.payload), "http://localhost:3300");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
type State = { error?: string; errors?: Record<string, string> };
const run = (name: string, action: (p: never, f: FormData) => Promise<State>, fields: Record<string, string>) =>
  within(name, action({} as never, form(fields)));
const pesos = (minor: number) => (minor / 100).toFixed(2);

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

const recordFields = (statementId: string, over: Record<string, string> = {}) => {
  const out = st(statementId)?.outstandingMinor ?? 0;
  return { id: uid(), statementId, expectedOutstandingMinor: String(out), amount: pesos(out), rest: "", reason: "", method: "", date: "", transactionRef: "", payerName: "", notes: "", ...over };
};
const record = async (statementId: string, over: Record<string, string> = {}) => {
  const fields = recordFields(statementId, over);
  const result = await run(`record ${JSON.stringify(over)}`, pay.recordPaymentAction, fields);
  return { ...result, id: fields.id, fields };
};
const recordOk = async (statementId: string, over: Record<string, string> = {}) => {
  const r = await record(statementId, over);
  expect(r.error, `record ${JSON.stringify(over)}`).toBeUndefined();
  return r.id;
};
const waive = async (statementId: string, over: Record<string, string> = {}) => {
  const fields = { id: uid(), statementId, expectedOutstandingMinor: String(st(statementId)?.outstandingMinor ?? 0), reason: "agreed to forgive", ...over };
  const result = await run("waive", pay.waiveRestAction, fields);
  return { ...result, id: fields.id, fields };
};
const waiveOk = async (statementId: string) => {
  const r = await waive(statementId);
  expect(r.error, "waive").toBeUndefined();
  return r.id;
};
const reverse = (paymentId: string, reason = "recorded on the wrong person") => run("reverse", pay.reversePaymentAction, { paymentId, reason });
const approve = (paymentId: string, over: Record<string, string> = {}) => run("approve", pay.approvePaymentAction, { paymentId, ...over });
const decline = (paymentId: string, reason = "cannot find it") => run("decline", pay.declinePaymentAction, { paymentId, reason });

let ref = 0;
const reportFields = (statementId: string, over: Record<string, string> = {}) => ({
  statementId,
  destinationMethodId: gcash.id,
  sendingAppChoice: "Maya",
  amountPesos: pesos(st(statementId).outstandingMinor),
  transactionRef: `REF-S2-${1000 + ++ref}`,
  transactionDate: "2026-12-23T10:00",
  notes: "",
  expectedRevision: "0",
  ...over,
});
/** Success is a redirect. */
const submit = async (u: User, statementId: string, over: Record<string, string> = {}) => {
  const before = h.user;
  signIn(u);
  const had = new Set(rows().map((p) => p.id));
  let result: State | undefined;
  try {
    result = await run("member submit", memberActions.submitPaymentAction as never, reportFields(statementId, over));
  } catch (e) {
    if (!(e as Error).message.startsWith("REDIRECT:/payments?sent=1")) throw e;
  } finally {
    h.user = before;
  }
  return { result, payment: rows().find((p) => !had.has(p.id)) };
};
const submitOk = async (u: User, statementId: string, over: Record<string, string> = {}) => {
  const { result, payment } = await submit(u, statementId, over);
  expect(result, "member submit").toBeUndefined();
  return payment!.id;
};
const submitShared = async (statementId: string, over: Record<string, string> = {}) => {
  const before = h.user;
  h.user = null;
  h.ip++;
  const token = shareToken(st(statementId));
  const had = new Set(rows().map((p) => p.id));
  let result: State | undefined;
  try {
    result = await within("guest submit", shareActions.submitSharedPaymentAction(token, {}, form(reportFields(statementId, over))));
  } catch (e) {
    if (!(e as Error).message.startsWith(`REDIRECT:/s/${token}?sent=1`)) throw e;
  } finally {
    h.user = before;
  }
  return { result, payment: rows().find((p) => !had.has(p.id)) };
};

/** outstanding = max(0, amount - received - waived), and the status follows it. */
function checkBalances() {
  for (const x of statements()) {
    const mine = rows(x.id);
    const counted = mine.filter((p) => p.status === "APPROVED").reduce((sum, p) => sum + p.amountMinor + p.waivedMinor, 0);
    const where = `statement ${x.reference} ${x.status} amount ${x.amountMinor} out ${x.outstandingMinor}`;
    if (x.status === "CANCELLED") {
      expect(x.outstandingMinor, where).toBe(0);
      expect(mine.filter((p) => p.status === "APPROVED"), `${where}: cancelled with money on it`).toEqual([]);
      continue;
    }
    expect(x.outstandingMinor, where).toBe(Math.max(0, x.amountMinor - counted));
    if (mine.some((p) => p.status === "PENDING")) expect(x.status, where).toBe("UNDER_VERIFICATION");
    else if (x.outstandingMinor === 0) expect(x.status, where).toBe("PAID");
    else expect(["UNPAID", "OVERDUE"], where).toContain(x.status);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  db = createTestDb();
  h.db = db;
  n = 0;
  ref = 0;
  admin = addUser("admin@example.com", "Admin", { role: "ADMIN" });
  admin2 = addUser("admin2@example.com", "Admin Two", { role: "ADMIN" });
  ana = addUser("ana@example.com", "Ana");
  ben = addUser("ben@example.com", "Ben");
  gus = addGuest("Gus");
  ged = addGuest("Ged", "ged@example.com");
  dee = addUser("dee@example.com", "Dee");
  gcash = db.insert(s.paymentMethods).values({ kind: "GCASH", label: "GCash", accountName: "K", accountNumber: "0917", isActive: true }).returning().get();
  const made = createBill(db, {
    billId,
    title: "Dinner",
    note: "",
    dueDate: DUE,
    split: { v: 1, method: "EQUAL", totalMinor: 180000, participants: [admin.id, ana.id, ben.id, gus.id, ged.id, dee.id] },
    actorId: admin.id,
    now: NOW,
  });
  if (!made.ok) throw new Error(`bill: ${JSON.stringify(made)}`);
  signIn(admin);
});

afterEach(() => {
  checkBalances();
  vi.useRealTimers();
});

function editForm(over: { total?: number; revision?: number; title?: string } = {}) {
  return form({
    billId,
    title: over.title ?? "Dinner",
    note: "",
    dueDate: DUE,
    expectedRevision: String(over.revision ?? 0),
    split: JSON.stringify({ v: 1, method: "EQUAL", totalMinor: over.total ?? 180000, participants: [admin.id, ana.id, ben.id, gus.id, ged.id, dee.id] }),
  });
}

// ---------------------------------------------------------------------------------------------------------------
describe("recordPaymentAction", () => {
  it("REC-01 exact amount: ADMIN row, PAID, audit with balance, one confirmation email, nothing invented", async () => {
    const x = of(ana).id;
    const a = audits().length;
    const m = mails().length;
    const id = await recordOk(x);
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expect(rows(x)).toHaveLength(1);
    expect(row(id)).toMatchObject({
      status: "APPROVED",
      source: "ADMIN",
      userId: ana.id,
      amountMinor: 30000,
      waivedMinor: 0,
      reportedMinor: null,
      destinationMethodId: null,
      sendingApp: null,
      transactionRef: null,
      transactionRefNorm: null,
      transactionDate: null,
      payerName: null,
      notes: null,
      adjustmentNote: null,
      reviewedBy: admin.id,
      submittedAt: NOW,
      reviewedAt: NOW,
    });
    expectAudit(a, 0);
    const sent = mails().slice(m);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "PAYMENT_APPROVED", toEmail: "ana@example.com", statementId: x });
    expect(skipReason(db, sent[0])).toBeNull();
    expect((await render(sent[0])).text).not.toMatch(/still due|waived/i);
  });

  it("REC-02 partial then the rest: two rows, balance steps down, each email says where it stands", async () => {
    const x = of(ana).id;
    const first = await recordOk(x, { amount: "100", rest: "OWED" });
    expect(st(x)).toMatchObject({ status: "UNPAID", outstandingMinor: 20000 });
    expect(row(first)).toMatchObject({ amountMinor: 10000, waivedMinor: 0, adjustmentNote: null });
    const one = mails("PAYMENT_APPROVED")[0];
    expect(skipReason(db, one)).toBeNull();
    expect((await render(one)).text).toContain("₱200.00 is still due");
    expect((await render(one)).text).not.toMatch(/marked (as )?paid/i);
    await recordOk(x, { amount: "200" });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expect(rows(x).map((p) => p.amountMinor)).toEqual([10000, 20000]);
    expect(mails("PAYMENT_APPROVED")).toHaveLength(2);
  });

  it("REC-03 past the due date a part payment leaves the statement OVERDUE", async () => {
    vi.setSystemTime(new Date("2027-01-20T04:00:00Z"));
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    expect(st(x)).toMatchObject({ status: "OVERDUE", outstandingMinor: 20000 });
  });

  it("REC-04 waive at payment: received 100, waived 200, PAID, reason kept, email says waived", async () => {
    const x = of(ana).id;
    const id = await recordOk(x, { amount: "100", rest: "WAIVE", reason: "birthday treat" });
    expect(row(id)).toMatchObject({ amountMinor: 10000, waivedMinor: 20000, adjustmentNote: "birthday treat", source: "ADMIN" });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expect((await render(mails("PAYMENT_APPROVED")[0])).text).toContain("remaining ₱200.00 was waived");
    const detail = getBillDetail(db, billId)!.rows.find((r) => r.id === x)!;
    expect(detail).toMatchObject({ receivedMinor: 10000, waivedMinor: 20000 });
    const listed = listStatements(db, {}).find((r) => r.id === x)!;
    expect(settlementTotals([listed])).toMatchObject({ receivedMinor: 10000, waivedMinor: 20000, outstandingMinor: 0, overpaidMinor: 0 });
  });

  it("REC-05 overpaid needs a reason; with one it records the full amount and shows the excess", async () => {
    const x = of(ana).id;
    const before = state();
    expect((await record(x, { amount: "350" })).error).toBeTruthy();
    expect(state()).toEqual(before);
    const id = await recordOk(x, { amount: "350", reason: "sent extra for parking" });
    expect(row(id)).toMatchObject({ amountMinor: 35000, waivedMinor: 0, adjustmentNote: "sent extra for parking" });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    const listed = listStatements(db, {}).find((r) => r.id === x)!;
    expect(settlementTotals([listed])).toMatchObject({ receivedMinor: 35000, waivedMinor: 0, overpaidMinor: 5000 });
  });

  it("REC-06 less than owed with no choice, or a junk choice, is refused and writes nothing", async () => {
    const x = of(ana).id;
    const before = state();
    for (const rest of ["", "BOTH", "waive", "<b>"]) expect((await record(x, { amount: "100", rest })).error, rest).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("REC-07 reason bounds 3..200 for waiving and overpaying", async () => {
    const x = of(ana).id;
    const before = state();
    for (const reason of ["", "  ", "ab", "x".repeat(201)]) {
      expect((await record(x, { amount: "100", rest: "WAIVE", reason })).error, `waive ${reason.length}`).toBeTruthy();
      expect((await record(x, { amount: "301", reason })).error, `over ${reason.length}`).toBeTruthy();
    }
    expect(state()).toEqual(before);
    await recordOk(x, { amount: "100", rest: "WAIVE", reason: "abc" });
    await recordOk(of(ben).id, { amount: "301", reason: "y".repeat(200) });
  });

  it("REC-08 malformed amounts are refused: blank, zero, negative, NaN, words, huge, fractions of a centavo", async () => {
    const x = of(ana).id;
    const before = state();
    const bad = ["", " ", "0", "0.00", "-5", "-300", "NaN", "Infinity", "abc", "1e3", "0x10", "300.005", "0.001", "99999999999999999999", "300; DROP TABLE payment", "<script>"];
    for (const amount of bad) expect((await record(x, { amount, rest: "OWED", reason: "because reasons" })).error, `amount ${JSON.stringify(amount)}`).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("REC-09 more than PHP 1,000,000 is refused (the app's amount limit)", async () => {
    const x = of(ana).id;
    const before = state();
    expect((await record(x, { amount: "1000000.01", reason: "because reasons" })).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("REC-10 a stale or garbage balance is refused", async () => {
    const x = of(ana).id;
    const before = state();
    for (const expectedOutstandingMinor of ["", "abc", "-30000", "29999", "30000.5", "NaN"]) {
      expect((await record(x, { expectedOutstandingMinor, amount: "300" })).error, expectedOutstandingMinor).toBeTruthy();
    }
    expect(state()).toEqual(before);
  });

  it("REC-11 same id twice records once: no second row, email or audit (also after the statement reads PAID)", async () => {
    const x = of(ana).id;
    const first = await record(x);
    expect(first.error).toBeUndefined();
    const after = state();
    expect((await run("REC-11 replay", pay.recordPaymentAction, first.fields)).error).toBeUndefined();
    expect((await run("REC-11 replay 300.00 as 300", pay.recordPaymentAction, { ...first.fields, amount: "300" })).error).toBeUndefined();
    expect(state()).toEqual(after);
  });

  it("REC-12 same partial id replayed from the same open panel records once", async () => {
    const x = of(ana).id;
    const first = await record(x, { amount: "100", rest: "OWED" });
    const after = state();
    expect((await run("REC-12", pay.recordPaymentAction, first.fields)).error).toBeUndefined();
    expect(state()).toEqual(after);
  });

  it("REC-13 same id with another amount, or for another statement, or after undo, is refused", async () => {
    const x = of(ana).id;
    const first = await record(x, { amount: "100", rest: "OWED" });
    const after = state();
    expect((await run("REC-13 amount", pay.recordPaymentAction, { ...first.fields, amount: "150" })).error).toBeTruthy();
    expect((await run("REC-13 amount+fresh balance", pay.recordPaymentAction, { ...first.fields, amount: "200", expectedOutstandingMinor: "20000" })).error).toBeTruthy();
    expect((await run("REC-13 statement", pay.recordPaymentAction, { ...first.fields, statementId: of(ben).id, expectedOutstandingMinor: "30000" })).error).toBeTruthy();
    expect(state()).toEqual(after);
    expect((await reverse(first.id)).error).toBeUndefined();
    const undone = state();
    expect((await run("REC-13 after undo", pay.recordPaymentAction, { ...first.fields, expectedOutstandingMinor: "30000" })).error).toBeTruthy();
    expect(state()).toEqual(undone);
  });

  it("REC-14 blank or absurd id is refused", async () => {
    const x = of(ana).id;
    const before = state();
    for (const id of ["", " ", "x".repeat(5000)]) expect((await record(x, { id })).error, `id ${id.length}`).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("REC-15 two different ids for the same balance: the second is refused as stale (full and partial, one after another and at once)", async () => {
    for (const [u, over] of [
      [ana, {}],
      [ben, { amount: "100", rest: "OWED" }],
    ] as const) {
      const x = of(u).id;
      const a = recordFields(x, over);
      const b = { ...recordFields(x, over) };
      expect((await run("REC-15 a", pay.recordPaymentAction, a)).error).toBeUndefined();
      const after = state();
      expect((await run("REC-15 b", pay.recordPaymentAction, b)).error).toBeTruthy();
      expect(state()).toEqual(after);
    }
    const x = of(ged).id;
    const [r1, r2] = await within(
      "REC-15 parallel",
      Promise.all([pay.recordPaymentAction({}, form(recordFields(x, { amount: "100", rest: "OWED" }))), pay.recordPaymentAction({}, form(recordFields(x, { amount: "100", rest: "OWED" })))]),
    );
    expect([r1.error, r2.error].filter(Boolean)).toHaveLength(1);
    expect(rows(x)).toHaveLength(1);
  });

  it("REC-16 refused while a report is waiting, on PAID, on CANCELLED and for an unknown statement", async () => {
    const x = of(ana).id;
    await submitOk(ana, x, { amountPesos: "100" });
    const waiting = state();
    expect((await record(x)).error).toBeTruthy();
    expect((await record(x, { amount: "100", rest: "OWED" })).error).toBeTruthy();
    expect(state()).toEqual(waiting);
    const y = of(ben).id;
    await recordOk(y);
    const z = of(ged).id;
    expect((await run("cancel", stmtActions.cancelStatementAction as never, { statementId: z, reason: "not coming" })).error).toBeUndefined();
    const before = state();
    expect((await record(y, { amount: "10", expectedOutstandingMinor: "0", reason: "extra money" })).error).toBeTruthy();
    expect((await record(z, { amount: "300", expectedOutstandingMinor: "30000" })).error).toBeTruthy();
    expect((await record(z, { amount: "300", expectedOutstandingMinor: "0", reason: "extra money" })).error).toBeTruthy();
    expect((await record("no-such-statement", { amount: "300", expectedOutstandingMinor: "30000" })).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("REC-17 refused while the ambag is being edited (even by the same admin); allowed once the lock is gone", async () => {
    expect((await within("claim", editActions.claimEditLockAction(billId))).ok).toBe(true);
    const x = of(ana).id;
    const before = state();
    expect((await record(x)).error).toBeTruthy();
    expect(state()).toEqual(before);
    vi.setSystemTime(new Date(NOW.getTime() + 6 * 60_000));
    await recordOk(x);
  });

  it("REC-18 method variants: blank, CASH, a saved method; an unknown method is refused", async () => {
    const none = await recordOk(of(ana).id, { method: "" });
    const cash = await recordOk(of(ben).id, { method: "CASH" });
    const saved = await recordOk(of(ged).id, { method: gcash.id });
    expect(row(none)).toMatchObject({ destinationMethodId: null, sendingApp: null });
    expect(row(cash)).toMatchObject({ destinationMethodId: null, sendingApp: "Cash" });
    expect(row(saved)).toMatchObject({ destinationMethodId: gcash.id, sendingApp: null });
    const before = state();
    for (const method of ["nope", "cash money", "' OR 1=1 --"]) expect((await record(of(gus).id, { method })).error, method).toBeTruthy();
    expect(state()).toEqual(before);
    for (const [u, id] of [
      [ana, none],
      [ben, cash],
      [ged, saved],
    ] as const) {
      expect(listPaymentsForUser(db, u.id).map((p) => p.id), "history lists payments with no method too").toContain(id);
    }
  });

  it("REC-19 reference: optional, stored as given with a normalised copy, unique among live payments, free again after undo", async () => {
    const a = await recordOk(of(ana).id, { transactionRef: "  " });
    const b = await recordOk(of(ben).id, { transactionRef: "" });
    expect([row(a).transactionRef, row(a).transactionRefNorm, row(b).transactionRef, row(b).transactionRefNorm]).toEqual([null, null, null, null]);
    const c = await recordOk(of(ged).id, { transactionRef: "GC-123 456" });
    expect(row(c).transactionRefNorm).toBeTruthy();
    const x = of(gus).id;
    const before = { s: statements(), p: rows() };
    for (const transactionRef of ["gc123456", "GC.123-456"]) expect((await record(x, { transactionRef })).error, transactionRef).toBeTruthy();
    for (const transactionRef of ["---", "...", "r".repeat(65)]) expect((await record(x, { transactionRef })).error, transactionRef).toBeTruthy();
    expect({ s: statements(), p: rows() }).toEqual(before);
    expect((await reverse(c)).error).toBeUndefined();
    await recordOk(x, { transactionRef: "gc123456" });
  });

  it("REC-20 a reference reported by a member blocks recording until declined", async () => {
    const report = await submitOk(ana, of(ana).id, { transactionRef: "SHARED-REF-1" });
    const x = of(ben).id;
    expect((await record(x, { transactionRef: "shared ref 1" })).error).toBeTruthy();
    expect((await decline(report)).error).toBeUndefined();
    await recordOk(x, { transactionRef: "shared ref 1" });
  });

  it("REC-21 a member reporting a reference the admin recorded is refused and the admins are told it was recorded", async () => {
    await recordOk(of(ana).id, { transactionRef: "ADM-REF-77" });
    const before = rows();
    const { result } = await submit(ben, of(ben).id, { transactionRef: "adm ref 77" });
    expect(result?.errors?.transactionRef).toBeTruthy();
    expect(rows()).toEqual(before);
    const alert = mails("ADMIN_DUPLICATE_ATTEMPT");
    expect(alert.length).toBeGreaterThanOrEqual(1);
    expect((await render(alert[0])).text).toMatch(/record/i);
  });

  it("REC-22 date: blank stays unknown; a picked day is that Manila day; impossible or odd formats are refused", async () => {
    const x = of(ana).id;
    const before = state();
    for (const date of ["2026-02-30", "2026-13-01", "2026-12-32", "20/12/2026", "2026-12-20T10:00", "yesterday", "2026-12-2", "' OR 1=1"]) {
      expect((await record(x, { date })).error, date).toBeTruthy();
    }
    expect(state()).toEqual(before);
    const id = await recordOk(x, { date: "2026-12-20" });
    expect(manilaDateKey(row(id).transactionDate!)).toBe("2026-12-20");
    expect(row(id).submittedAt).toEqual(NOW);
    const old = await recordOk(of(ben).id, { date: "2020-01-01" });
    expect(manilaDateKey(row(old).transactionDate!)).toBe("2020-01-01");
  });

  it("REC-23 just past midnight in Manila, today is the Manila day; tomorrow is refused", async () => {
    vi.setSystemTime(new Date("2026-12-22T16:30:00Z")); // Dec 23 00:30 Manila
    const x = of(ana).id;
    expect((await record(x, { date: "2026-12-24" })).error).toBeTruthy();
    const id = await recordOk(x, { date: "2026-12-23" });
    expect(manilaDateKey(row(id).transactionDate!)).toBe("2026-12-23");
  });

  it("REC-24 just before midnight in Manila, the next day is still the future", async () => {
    vi.setSystemTime(new Date("2026-12-22T15:59:00Z")); // Dec 22 23:59 Manila
    const x = of(ana).id;
    expect((await record(x, { date: "2026-12-23" })).error).toBeTruthy();
    const id = await recordOk(x, { date: "2026-12-22" });
    expect(manilaDateKey(row(id).transactionDate!)).toBe("2026-12-22");
  });

  it("REC-25 payer and note: kept for admins only, never in history, share view or email; over-long refused", async () => {
    const x = of(ged).id;
    const before = state();
    expect((await record(x, { payerName: "p".repeat(81) })).error).toBeTruthy();
    expect((await record(x, { notes: "n".repeat(301) })).error).toBeTruthy();
    expect(state()).toEqual(before);
    const id = await recordOk(x, { payerName: "Secretpayer", notes: "Secretnote via Messenger" });
    expect(row(id)).toMatchObject({ payerName: "Secretpayer", notes: "Secretnote via Messenger", userId: ged.id });
    expect(JSON.stringify(listPaymentsForUser(db, ged.id))).not.toMatch(/Secret/);
    expect(JSON.stringify(getShareLinkView(db, { statement: st(x), user: ged }))).not.toMatch(/Secret/);
    expect(JSON.stringify(mails())).not.toMatch(/Secret/);
  });

  it("REC-26 hostile text is stored literally and escaped in email", async () => {
    const x = of(ana).id;
    const evil = `<script>alert(1)</script>'; DROP TABLE payment;--`;
    const id = await recordOk(x, { amount: "100", rest: "WAIVE", reason: evil, payerName: `<img src=x onerror=1>`, notes: evil });
    expect(row(id)).toMatchObject({ adjustmentNote: evil, notes: evil, payerName: "<img src=x onerror=1>" });
    for (const m of mails()) {
      expect((await render(m)).html).not.toMatch(/<script>|<img src=x/);
      expect(m.subject).not.toMatch(/[\r\n]/);
    }
  });

  it("REC-27 guest without email, and deactivated member: recorded, no email", async () => {
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, dee.id)).run();
    const m = mails().length;
    await recordOk(of(gus).id);
    await recordOk(of(dee).id);
    expect(st(of(gus).id).status).toBe("PAID");
    expect(st(of(dee).id).status).toBe("PAID");
    expect(mails()).toHaveLength(m);
  });

  it("REC-28 erased member: can still be recorded and undone, no email; erasure clears the payer's name", async () => {
    const x = of(dee).id;
    const first = await recordOk(x, { amount: "100", rest: "OWED", payerName: "Dee's mum" });
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, dee.id)).run();
    expect(erasePersonalData(db, { userId: dee.id, actorId: admin.id })).toMatchObject({ ok: true });
    expect(row(first).payerName).toBeNull();
    const m = mails().length;
    await recordOk(x, { amount: "200" });
    expect((await reverse(first)).error).toBeUndefined();
    expect(st(x).outstandingMinor).toBe(10000);
    expect(mails()).toHaveLength(m);
  });

  it("REC-29 the form's balance goes stale when the share changes by an edit", async () => {
    const x = of(ana).id;
    const stale = recordFields(x);
    await within("edit", editActions.updateBillAction({}, editForm({ total: 240000 }))).catch((e) => expect((e as Error).message).toMatch(/REDIRECT/));
    expect(st(x).amountMinor).toBe(40000);
    const before = state();
    expect((await run("REC-29", pay.recordPaymentAction, stale)).error).toBeTruthy();
    expect(state()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("waiveRestAction", () => {
  it("WAI-01 partial then waive: a zero row holding the waiver, PAID, audit, no email", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const m = mails().length;
    const a = audits().length;
    const id = await waiveOk(x);
    expect(row(id)).toMatchObject({ amountMinor: 0, waivedMinor: 20000, status: "APPROVED", source: "ADMIN", reviewedBy: admin.id, adjustmentNote: "agreed to forgive", transactionRef: null, destinationMethodId: null });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expectAudit(a, 0);
    expect(mails()).toHaveLength(m);
    expect(getBillDetail(db, billId)!.rows.find((r) => r.id === x)).toMatchObject({ receivedMinor: 10000, waivedMinor: 20000 });
  });

  it("WAI-02 nothing received yet (fresh, or only undone payments): refused", async () => {
    const x = of(ana).id;
    let before = state();
    expect((await waive(x)).error).toBeTruthy();
    expect(state()).toEqual(before);
    const p = await recordOk(x, { amount: "100", rest: "OWED" });
    await reverse(p);
    before = state();
    expect((await waive(x)).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("WAI-03 reason 3..200, stale balance, blank id, report waiting, edit lock: all refused", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const before = state();
    for (const reason of ["", "ab", "r".repeat(201)]) expect((await waive(x, { reason })).error, `reason ${reason.length}`).toBeTruthy();
    for (const expectedOutstandingMinor of ["30000", "0", "", "-1"]) expect((await waive(x, { expectedOutstandingMinor })).error, expectedOutstandingMinor).toBeTruthy();
    expect((await waive(x, { id: "" })).error).toBeTruthy();
    expect((await waive("no-such-statement", { expectedOutstandingMinor: "20000" })).error).toBeTruthy();
    expect(state()).toEqual(before);
    await within("claim", editActions.claimEditLockAction(billId));
    db.update(s.bills).set({ editingBy: admin2.id, editingUntil: new Date(NOW.getTime() + 60_000) }).where(eq(s.bills.id, billId)).run();
    const locked = state();
    expect((await waive(x)).error).toBeTruthy();
    expect(state()).toEqual(locked);
    db.update(s.bills).set({ editingBy: null, editingUntil: null }).where(eq(s.bills.id, billId)).run();
    await submitOk(ana, x);
    const waiting = state();
    expect((await waive(x)).error).toBeTruthy();
    expect(state()).toEqual(waiting);
  });

  it("WAI-04 same id twice waives once; same id for another statement refused; a second id is refused as stale", async () => {
    const x = of(ana).id;
    const y = of(ben).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    await recordOk(y, { amount: "100", rest: "OWED" });
    const first = await waive(x);
    const after = state();
    expect((await run("WAI-04 replay", pay.waiveRestAction, first.fields)).error).toBeUndefined();
    expect((await run("WAI-04 other statement", pay.waiveRestAction, { ...first.fields, statementId: y })).error).toBeTruthy();
    expect((await run("WAI-04 second id", pay.waiveRestAction, { ...first.fields, id: uid() })).error).toBeTruthy();
    expect(state()).toEqual(after);
  });

  it("WAI-05 an id already used by a payment cannot also waive", async () => {
    const x = of(ana).id;
    const p = await record(x, { amount: "100", rest: "OWED" });
    const before = state();
    expect((await waive(x, { id: p.id })).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("WAI-06 one waiver covers what is left after a member's approved part payment", async () => {
    const x = of(ana).id;
    await approve(await submitOk(ana, x, { amountPesos: "250" }), { rest: "OWED" });
    const id = await waiveOk(x);
    expect(row(id).waivedMinor).toBe(5000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("reversePaymentAction", () => {
  it("REV-01 undo an exact payment: row kept as REVERSED with who/when/why, balance back, audit, reversal email", async () => {
    const x = of(ana).id;
    const id = await recordOk(x, { transactionRef: "UNDO-REF-1" });
    const before = row(id);
    vi.setSystemTime(new Date(NOW.getTime() + 3600_000));
    const a = audits().length;
    const m = mails().length;
    expect((await reverse(id)).error).toBeUndefined();
    expect(row(id)).toEqual({ ...before, status: "REVERSED", reversedBy: admin.id, reversedAt: new Date(NOW.getTime() + 3600_000), reversalReason: "recorded on the wrong person" });
    expect(st(x)).toMatchObject({ status: "UNPAID", outstandingMinor: 30000 });
    expectAudit(a, 30000);
    const sent = mails().slice(m);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "PAYMENT_REVERSED", toEmail: "ana@example.com" });
    const text = (await render(sent[0])).text;
    expect(text).toContain("recorded on the wrong person");
    expect(text).toContain("₱300.00");
    expect(skipReason(db, sent[0])).toBeNull();
    const confirmation = mails("PAYMENT_APPROVED")[0];
    expect(skipReason(db, confirmation), "queued confirmation of an undone payment is skipped").toBeTruthy();
    expect(listPaymentsForUser(db, ana.id)[0]).toMatchObject({ id, status: "REVERSED", reversalReason: "recorded on the wrong person" });
  });

  it("REV-02 undo twice: success, nothing more written", async () => {
    const id = await recordOk(of(ana).id);
    await reverse(id);
    const after = state();
    expect((await reverse(id, "another reason")).error).toBeUndefined();
    expect(state()).toEqual(after);
  });

  it("REV-03 past the due date an undone payment leaves the statement OVERDUE", async () => {
    vi.setSystemTime(new Date("2027-01-20T04:00:00Z"));
    const x = of(ana).id;
    await reverse(await recordOk(x));
    expect(st(x)).toMatchObject({ status: "OVERDUE", outstandingMinor: 30000 });
  });

  it("REV-04 reason 3..300; unknown, PENDING and DECLINED payments refused", async () => {
    const x = of(ana).id;
    const id = await recordOk(x);
    const before = state();
    for (const reason of ["", "   ", "ab", "r".repeat(301)]) expect((await reverse(id, reason)).error, `reason ${reason.length}`).toBeTruthy();
    expect((await reverse("no-such-payment")).error).toBeTruthy();
    expect((await reverse("")).error).toBeTruthy();
    const pending = await submitOk(ben, of(ben).id);
    expect((await reverse(pending)).error).toBeTruthy();
    await decline(pending);
    expect((await reverse(pending)).error).toBeTruthy();
    expect(rows(x)).toEqual(before.payments);
    expect((await reverse(id, "abc")).error).toBeUndefined();
    const y = await recordOk(x);
    expect((await reverse(y, "r".repeat(300))).error).toBeUndefined();
  });

  it("REV-05 refused while another report is waiting", async () => {
    const x = of(ana).id;
    const id = await recordOk(x, { amount: "100", rest: "OWED" });
    await submitOk(ana, x);
    const before = state();
    expect((await reverse(id)).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("REV-06 refused while the ambag is being edited", async () => {
    const id = await recordOk(of(ana).id, { amount: "100", rest: "OWED" });
    // Money on the bill blocks claiming the lock, so set it directly.
    db.update(s.bills).set({ editingBy: admin2.id, editingUntil: new Date(NOW.getTime() + 60_000) }).where(eq(s.bills.id, billId)).run();
    const before = state();
    expect((await reverse(id)).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("REV-07 undoing only a waiver brings the rest back and emails the reason and balance", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const w = await waiveOk(x);
    const m = mails().length;
    expect((await reverse(w)).error).toBeUndefined();
    expect(st(x)).toMatchObject({ status: "UNPAID", outstandingMinor: 20000 });
    expect(mails()).toHaveLength(m + 1);
    const { text } = await render(mails("PAYMENT_REVERSED")[0]);
    expect(text).toContain("had waived ₱200.00");
    expect(text).toContain("recorded on the wrong person");
    expect(text).toContain("₱200.00 is now due");
    expect(text).not.toContain("₱0.00");
  });

  it("REV-08 undoing the only payment under a separate waiver is refused until the waiver is undone", async () => {
    const x = of(ana).id;
    const p = await recordOk(x, { amount: "100", rest: "OWED" });
    const w = await waiveOk(x);
    const before = state();
    expect((await reverse(p)).error).toMatch(/waiver/i);
    expect(state()).toEqual(before);
    await reverse(w);
    expect((await reverse(p)).error).toBeUndefined();
    expect(st(x).outstandingMinor).toBe(30000);
    await recordOk(x);
    expect(st(x).status).toBe("PAID");
  });

  it("REV-09 two payments plus a waiver, undone in every order, then paid again", async () => {
    const orders = ["ABW", "AWB", "BAW", "BWA", "WAB", "WBA"];
    const who = [ana, ben, gus, ged, dee, ana];
    for (const [i, order] of orders.entries()) {
      if (i === 5) await reverse(rows(of(ana).id).find((p) => p.status === "APPROVED")!.id);
      const x = of(who[i]).id;
      const ids: Record<string, string> = {};
      ids.A = await recordOk(x, { amount: "100", rest: "OWED" });
      ids.B = await recordOk(x, { amount: "50", rest: "OWED" });
      ids.W = await waiveOk(x);
      const left = new Set(["A", "B", "W"]);
      const queue = order.split("");
      let guard = 0;
      while (queue.length && guard++ < 10) {
        const k = queue.shift()!;
        const lastMoney = k !== "W" && left.has("W") && !left.has(k === "A" ? "B" : "A");
        const before = state();
        const r = await reverse(ids[k]);
        if (lastMoney) {
          expect(r.error, `${order}: ${k} must be refused while the waiver stands`).toBeTruthy();
          expect(state()).toEqual(before);
          queue.push(k);
        } else {
          expect(r.error, `${order}: ${k}`).toBeUndefined();
          left.delete(k);
        }
        checkBalances();
      }
      expect(st(x), order).toMatchObject({ status: "UNPAID", outstandingMinor: 30000 });
      await recordOk(x);
      expect(st(x).status, order).toBe("PAID");
    }
  });

  it("REV-10 waive-at-payment and overpaid rows undo with their waiver / excess, in both orders with an earlier part payment", async () => {
    const cases: [User, Record<string, string>][] = [
      [ana, { amount: "100", rest: "WAIVE", reason: "forgiven" }],
      [ben, { amount: "250", reason: "sent extra" }],
    ];
    for (const [u, second] of cases) {
      const x = of(u).id;
      for (const firstUndo of ["A", "B"]) {
        const a = await recordOk(x, { amount: "100", rest: "OWED" });
        const b = await recordOk(x, second);
        expect(st(x).status).toBe("PAID");
        for (const id of firstUndo === "A" ? [a, b] : [b, a]) {
          expect((await reverse(id)).error).toBeUndefined();
          checkBalances();
        }
        expect(st(x)).toMatchObject({ status: "UNPAID", outstandingMinor: 30000 });
      }
    }
    expect(mails("PAYMENT_REVERSED")).toHaveLength(8);
  });

  it("REV-11 a member's approved report can be undone; the reference is free and they can report again", async () => {
    const x = of(ana).id;
    const p = await submitOk(ana, x, { transactionRef: "MEMBER-REF-9" });
    await approve(p);
    expect((await reverse(p)).error).toBeUndefined();
    expect(row(p)).toMatchObject({ status: "REVERSED", source: "MEMBER", reviewedBy: admin.id });
    const again = await submitOk(ana, x, { transactionRef: "member ref 9" });
    expect(st(x).status).toBe("UNDER_VERIFICATION");
    await approve(again);
    expect(st(x).status).toBe("PAID");
  });

  it("REV-12 a reversed payment cannot be approved again or declined back to life", async () => {
    const x = of(ana).id;
    const p = await submitOk(ana, x);
    await approve(p);
    await reverse(p);
    const before = state();
    expect((await approve(p)).error).toBeTruthy();
    expect((await decline(p)).error).toBeTruthy();
    expect(state()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("approvePaymentAction", () => {
  const report = async (amountPesos = "300") => ({ x: of(ana).id, p: await submitOk(ana, of(ana).id, { amountPesos }) });

  it("APP-01 no amount field means as reported; exact approval settles", async () => {
    const { x, p } = await report();
    const a = audits().length;
    expect((await approve(p)).error).toBeUndefined();
    expect(row(p)).toMatchObject({ status: "APPROVED", amountMinor: 30000, waivedMinor: 0, reviewedBy: admin.id, source: "MEMBER" });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expectAudit(a, 0);
    expect(mails("PAYMENT_APPROVED")).toHaveLength(1);
  });

  it("APP-02 reported less with no choice is refused; OWED needs no reason and leaves the rest", async () => {
    const { x, p } = await report("200");
    const before = state();
    expect((await approve(p)).error).toBeTruthy();
    expect((await approve(p, { rest: "junk" })).error).toBeTruthy();
    expect(state()).toEqual(before);
    expect((await approve(p, { rest: "OWED" })).error).toBeUndefined();
    expect(row(p)).toMatchObject({ amountMinor: 20000, waivedMinor: 0 });
    expect(st(x)).toMatchObject({ status: "UNPAID", outstandingMinor: 10000 });
    expect((await render(mails("PAYMENT_APPROVED")[0])).text).toContain("₱100.00 is still due");
    expect(skipReason(db, mails("PAYMENT_APPROVED")[0])).toBeNull();
  });

  it("APP-03 corrected below: amount arrived is counted, the reported figure is kept, audit has both", async () => {
    const { x, p } = await report("300");
    const a = audits().length;
    expect((await approve(p, { amount: "120.50", rest: "OWED" })).error).toBeUndefined();
    expect(row(p)).toMatchObject({ amountMinor: 12050, reportedMinor: 30000, waivedMinor: 0 });
    expect(st(x)).toMatchObject({ status: "UNPAID", outstandingMinor: 17950 });
    expectAudit(a, 17950);
    expect(audits().slice(a).some((e) => Object.values(meta(e)).includes(30000))).toBe(true);
  });

  it("APP-04 corrected below with waive needs a reason", async () => {
    const { x, p } = await report("300");
    const before = state();
    for (const adjustmentNote of ["", "ab", "r".repeat(201)]) expect((await approve(p, { amount: "100", rest: "WAIVE", adjustmentNote })).error, `${adjustmentNote.length}`).toBeTruthy();
    expect(state()).toEqual(before);
    expect((await approve(p, { amount: "100", rest: "WAIVE", adjustmentNote: "kind of us" })).error).toBeUndefined();
    expect(row(p)).toMatchObject({ amountMinor: 10000, waivedMinor: 20000, reportedMinor: 30000, adjustmentNote: "kind of us" });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expect((await render(mails("PAYMENT_APPROVED")[0])).text).toContain("remaining ₱200.00 was waived");
  });

  it("APP-05 corrected above needs a reason, then records the excess", async () => {
    const { x, p } = await report("300");
    const before = state();
    expect((await approve(p, { amount: "400" })).error).toBeTruthy();
    expect(state()).toEqual(before);
    expect((await approve(p, { amount: "400", adjustmentNote: "sent more" })).error).toBeUndefined();
    expect(row(p)).toMatchObject({ amountMinor: 40000, reportedMinor: 30000, waivedMinor: 0 });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
  });

  it("APP-06 malformed corrected amounts are refused", async () => {
    const { p } = await report();
    const before = state();
    for (const amount of ["0", "-1", "abc", "NaN", "300.005", "99999999999999999999", "<script>"]) {
      expect((await approve(p, { amount, rest: "OWED", adjustmentNote: "because reasons" })).error, amount).toBeTruthy();
    }
    expect(state()).toEqual(before);
  });

  it("APP-07 approving twice is a no-op success; a second approval with another amount changes nothing", async () => {
    const { p } = await report("300");
    await approve(p);
    const after = state();
    expect((await approve(p)).error).toBeUndefined();
    await approve(p, { amount: "100", rest: "OWED" });
    expect(state()).toEqual(after);
  });

  it("APP-08 unknown and declined payments refused", async () => {
    const { p } = await report();
    await decline(p);
    const before = state();
    expect((await approve(p)).error).toBeTruthy();
    expect((await approve("nope")).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("APP-09 report on a partly paid statement: more than the rest needs a reason; less needs a choice; corrected to the rest settles", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const p = await submitOk(ana, x, { amountPesos: "250" });
    expect(listStatements(db, {}).find((r) => r.id === x)).toMatchObject({ pendingMinor: 25000, receivedMinor: 10000, outstandingMinor: 20000 });
    let before = state();
    expect((await approve(p)).error, "250 against 200 owed is overpaid: needs a reason").toBeTruthy();
    expect(state()).toEqual(before);
    await decline(p);
    const q = await submitOk(ana, x, { amountPesos: "150" });
    before = state();
    expect((await approve(q)).error).toBeTruthy();
    expect(state()).toEqual(before);
    await approve(q, { amount: "200" });
    expect(st(x)).toMatchObject({ status: "PAID", outstandingMinor: 0 });
    expect(row(q)).toMatchObject({ amountMinor: 20000, reportedMinor: 15000 });
  });

  it("APP-10 guest report on a partly paid statement approves and settles", async () => {
    const x = of(gus).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const { result, payment } = await submitShared(x);
    expect(result).toBeUndefined();
    expect(payment).toMatchObject({ amountMinor: 20000, status: "PENDING" });
    await approve(payment!.id);
    expect(st(x).status).toBe("PAID");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("declinePaymentAction", () => {
  it("DEC-01 declining a report on a partly paid statement leaves the balance and reopens it", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const p = await submitOk(ana, x);
    expect((await decline(p)).error).toBeUndefined();
    expect(st(x)).toMatchObject({ status: "UNPAID", outstandingMinor: 20000 });
    expect(row(p).status).toBe("DECLINED");
    expect(mails("PAYMENT_DECLINED")).toHaveLength(1);
  });

  it("DEC-02 a recorded or reversed payment cannot be declined", async () => {
    const id = await recordOk(of(ana).id);
    let before = state();
    expect((await decline(id)).error).toBeTruthy();
    expect(state()).toEqual(before);
    await reverse(id);
    before = state();
    expect((await decline(id)).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("DEC-03 declined then reused reference: member can report it again", async () => {
    const x = of(ana).id;
    await decline(await submitOk(ana, x, { transactionRef: "AGAIN-REF-1" }));
    await submitOk(ana, x, { transactionRef: "AGAIN-REF-1" });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("authorization: record, waive, reverse, approve, decline", () => {
  const callers: [string, () => void][] = [
    ["signed out", () => signIn(null)],
    ["member", () => signIn(ana)],
    ["guest-like member session", () => signIn(ged)],
    ["deactivated admin", () => signIn(admin2, { isActive: false })],
    ["session says admin, row deactivated", () => (db.update(s.users).set({ isActive: false }).where(eq(s.users.id, admin2.id)).run(), signIn(admin2, { isActive: true }))],
    ["session says admin, row is member", () => signIn(ben, { role: "ADMIN" })],
  ];
  const actions: [string, () => Promise<() => Promise<State>>][] = [
    ["record", async () => () => run("auth record", pay.recordPaymentAction, recordFields(of(ana).id))],
    [
      "waive",
      async () => {
        await recordOk(of(ana).id, { amount: "100", rest: "OWED" });
        return () => run("auth waive", pay.waiveRestAction, { id: uid(), statementId: of(ana).id, expectedOutstandingMinor: "20000", reason: "agreed" });
      },
    ],
    [
      "reverse",
      async () => {
        const id = await recordOk(of(ana).id);
        return () => reverse(id);
      },
    ],
    [
      "approve",
      async () => {
        const id = await submitOk(ana, of(ana).id);
        return () => approve(id);
      },
    ],
    [
      "decline",
      async () => {
        const id = await submitOk(ana, of(ana).id);
        return () => decline(id);
      },
    ],
  ];
  for (const [action, prepare] of actions) {
    for (const [who, become] of callers) {
      it(`AUTH ${action}: ${who} is refused and nothing changes`, async () => {
        const call = await prepare();
        become();
        const before = state();
        const outcome = await call().then(
          (r) => (r.error ? "refused" : "ACCEPTED"),
          (e: Error) => (/^(REDIRECT|NOT_FOUND):/.test(e.message) ? "refused" : `threw ${e.message}`),
        );
        expect(outcome).toBe("refused");
        expect(state()).toEqual(before);
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
describe("existing actions once money has arrived", () => {
  const cancel = (statementId: string) => run("cancel statement", stmtActions.cancelStatementAction as never, { statementId, reason: "not coming" });
  const lateFee = (statementId: string) => run("remove late fee", stmtActions.removeLateFeeAction as never, { statementId });
  const redirected = async (work: Promise<State>): Promise<State> => {
    try {
      return await work;
    } catch (e) {
      expect((e as Error).message).toMatch(/^REDIRECT:/);
      return {};
    }
  };
  const cancelBill = () => redirected(run("cancel bill", billActions.cancelBillAction as never, { billId, reason: "called off" }));
  const edit = (over: Parameters<typeof editForm>[0] = {}) => redirected(within("edit bill", editActions.updateBillAction({}, editForm(over))));
  const shapes: [string, (x: string) => Promise<string[]>][] = [
    ["part payment", async (x) => [await recordOk(x, { amount: "100", rest: "OWED" })]],
    ["paid in full", async (x) => [await recordOk(x)]],
    ["paid with waiver", async (x) => [await recordOk(x, { amount: "100", rest: "WAIVE", reason: "forgiven" })]],
    [
      "member part approved",
      async (x) => {
        const p = await submitOk(ana, x, { amountPesos: "100" });
        await approve(p, { rest: "OWED" });
        return [p];
      },
    ],
  ];

  for (const [name, make] of shapes) {
    it(`GRD ${name}: cancel statement, cancel ambag, edit and edit lock refused; allowed after undo`, async () => {
      const x = of(ana).id;
      const ids = await make(x);
      const before = state();
      expect((await cancel(x)).error, "cancel statement").toBeTruthy();
      expect((await cancelBill()).error, "cancel ambag").toBeTruthy();
      expect((await edit({ total: 240000 })).error, "edit ambag").toBeTruthy();
      expect((await within("claim", editActions.claimEditLockAction(billId))).ok, "claim lock").toBe(false);
      expect(state()).toEqual(before);
      for (const id of ids) expect((await reverse(id)).error).toBeUndefined();
      expect((await within("claim", editActions.claimEditLockAction(billId))).ok).toBe(true);
      await within("release", editActions.releaseEditLockAction(billId));
      expect((await edit({ total: 240000 })).error).toBeUndefined();
      expect(st(x)).toMatchObject({ amountMinor: 40000, outstandingMinor: 40000, status: "UNPAID" });
      expect((await cancel(x)).error).toBeUndefined();
      expect(st(x)).toMatchObject({ status: "CANCELLED", outstandingMinor: 0 });
      expect((await cancelBill()).error).toBeUndefined();
    });
  }

  it("GRD the refusal names the reason: someone has already paid", async () => {
    await recordOk(of(ana).id, { amount: "100", rest: "OWED" });
    expect((await cancel(of(ana).id)).error).toMatch(/paid/i);
    expect((await cancelBill()).error).toMatch(/paid/i);
    expect((await edit({ total: 240000 })).error).toMatch(/paid/i);
    const lock = await within("claim", editActions.claimEditLockAction(billId));
    expect(!lock.ok && lock.message).toMatch(/paid/i);
  });

  it("GRD a title-only edit is refused once money arrived", async () => {
    await recordOk(of(ana).id, { amount: "100", rest: "OWED" });
    const before = state();
    expect((await edit({ title: "Renamed" })).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("GRD undone payer removed by an edit and added back owes the full share again", async () => {
    const x = of(ana).id;
    await reverse(await recordOk(x, { amount: "100", rest: "OWED" }));
    const without = form({ billId, title: "Dinner", note: "", dueDate: DUE, expectedRevision: "0", split: JSON.stringify({ v: 1, method: "EQUAL", totalMinor: 150000, participants: [admin.id, ben.id, gus.id, ged.id, dee.id] }) });
    expect((await redirected(within("edit remove", editActions.updateBillAction({}, without)))).error).toBeUndefined();
    expect(st(x)).toMatchObject({ status: "CANCELLED", outstandingMinor: 0 });
    expect((await edit({ revision: 1 })).error).toBeUndefined();
    expect(st(x)).toMatchObject({ status: "UNPAID", amountMinor: 30000, outstandingMinor: 30000 });
  });

  it("GRD a statement with no money on it can still be cancelled while another in the ambag has money", async () => {
    await recordOk(of(ana).id, { amount: "100", rest: "OWED" });
    expect((await cancel(of(ben).id)).error).toBeUndefined();
  });

  it("GRD partly paid with a new report waiting: still refused", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    await submitOk(ana, x);
    const before = state();
    expect((await cancel(x)).error).toBeTruthy();
    expect((await cancelBill()).error).toBeTruthy();
    expect((await edit({ total: 240000 })).error).toBeTruthy();
    expect((await edit({ title: "Renamed" })).error).toBeTruthy();
    expect(state()).toEqual(before);
  });

  it("GRD late fee on a statement: kept once money arrived, removable after undo", async () => {
    const x = monthly().statement.id;
    db.update(s.statements).set({ amountMinor: 32000, penaltyMinor: 2000, outstandingMinor: 32000 }).where(eq(s.statements.id, x)).run();
    const id = await recordOk(x, { amount: "310", rest: "OWED" });
    const before = state();
    expect((await lateFee(x)).error).toBeTruthy();
    expect(state()).toEqual(before);
    await reverse(id);
    expect((await lateFee(x)).error).toBeUndefined();
    expect(st(x)).toMatchObject({ amountMinor: 30000, penaltyMinor: 0, outstandingMinor: 30000 });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("submit payment after a partial and after an undo (member and guest)", () => {
  it("SUB-01 member reports the rest after a part payment: pending row, balance untouched until approval", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const p = await submitOk(ana, x, { amountPesos: "200" });
    expect(row(p)).toMatchObject({ status: "PENDING", source: "MEMBER", amountMinor: 20000 });
    expect(st(x)).toMatchObject({ status: "UNDER_VERIFICATION", outstandingMinor: 20000 });
    const verify = mails("ADMIN_VERIFY_REQUEST")[0];
    expect((await render(verify)).text).toContain("₱200.00");
  });

  it("SUB-02 member and guest report again after an undo, with the same reference", async () => {
    const a = of(ana).id;
    await reverse(await recordOk(a, { transactionRef: "REUSE-AFTER-UNDO" }));
    await submitOk(ana, a, { transactionRef: "REUSE-AFTER-UNDO" });
    expect(st(a).status).toBe("UNDER_VERIFICATION");
    const g = of(gus).id;
    await reverse(await recordOk(g));
    const r = await submitShared(g);
    expect(r.result).toBeUndefined();
    expect(st(g).status).toBe("UNDER_VERIFICATION");
  });

  it("SUB-03 nobody can report on a statement settled by the admin", async () => {
    const a = of(ana).id;
    const g = of(gus).id;
    await recordOk(a);
    await recordOk(g);
    const before = rows();
    expect((await submit(ana, a, { amountPesos: "1" })).result?.error).toBeTruthy();
    expect((await submitShared(g, { amountPesos: "1" })).result?.error).toBeTruthy();
    expect(rows()).toEqual(before);
  });

  it("SUB-04 guest's private link shows paid without a report, then the reversal reason after an undo", async () => {
    const g = of(gus).id;
    const id = await recordOk(g);
    let view = getShareLinkView(db, { statement: st(g), user: gus });
    expect(view).toMatchObject({ status: "PAID", payable: false });
    expect(view.settlement).toMatchObject({ receivedMinor: 30000, outstandingMinor: 0 });
    await reverse(id, "was for someone else");
    view = getShareLinkView(db, { statement: st(g), user: gus });
    expect(view).toMatchObject({ status: "UNPAID", payable: true, latestPayment: { status: "REVERSED", reversalReason: "was for someone else" } });
  });
});

// ---------------------------------------------------------------------------------------------------------------
/** A monthly statement for Ana, due Dec 10 2026, on a plan charging PHP 10 per late day. */
function monthly() {
  const plan = db
    .insert(s.subscriptions)
    .values({ name: "Spotify", refPrefix: "SPOT", feeMinor: 30000, issueDay: 1, dueDay: 10, penaltyMinor: 1000, penaltyEveryDays: 1, penaltySince: new Date("2026-11-01T00:00:00Z") })
    .returning()
    .get();
  db.insert(s.memberships).values({ userId: ana.id, subscriptionId: plan.id, startPeriod: "2026-12" }).run();
  const statement = db
    .insert(s.statements)
    .values({ reference: "SPOT-202612-AAAAAA", userId: ana.id, subscriptionId: plan.id, period: "2026-12", subscriptionName: "Spotify", amountMinor: 30000, outstandingMinor: 30000, currency: "PHP", issuedAt: new Date("2026-12-01T00:00:00Z"), dueAt: dueDateOf("2026-12", 10) })
    .returning()
    .get();
  return { plan, statement };
}
/** Noon in Manila on the given December day. */
const dec = (day: number) => new Date(Date.UTC(2026, 11, day, 4));
const goto = (day: number) => vi.setSystemTime(dec(day));
const fee = (statementId: string) => db.select().from(s.penalties).where(eq(s.penalties.statementId, statementId)).get();
const accrue = (day: number) => {
  goto(day);
  markOverdue(db, dec(day));
  accruePenalties(db, dec(day));
};

describe("late fees on monthly statements", () => {
  it("LATE-01 keeps counting after a part payment", async () => {
    const x = monthly().statement.id;
    goto(12);
    await recordOk(x, { amount: "1", rest: "OWED" });
    accrue(20);
    expect(fee(x)).toMatchObject({ lateDays: 10, amountMinor: 10000 });
  });

  it("LATE-02 a dated admin payment ends the count on that date, even after the job had counted further", async () => {
    const x = monthly().statement.id;
    accrue(18);
    expect(fee(x)?.lateDays).toBe(8);
    goto(20);
    await recordOk(x, { date: "2026-12-12" });
    accrue(22);
    expect(fee(x)).toMatchObject({ lateDays: 2, amountMinor: 2000 });
  });

  it("LATE-03 an undated admin payment ends the count on the day it was recorded", async () => {
    const x = monthly().statement.id;
    goto(14);
    await recordOk(x);
    accrue(22);
    expect(fee(x)).toMatchObject({ lateDays: 4, amountMinor: 4000 });
  });

  it("LATE-04 part payment then the rest: the count ends at the latest effective date", async () => {
    const x = monthly().statement.id;
    goto(19);
    await recordOk(x, { amount: "100", rest: "OWED", date: "2026-12-19" });
    await recordOk(x, { date: "2026-12-12" });
    accrue(22);
    expect(fee(x)?.lateDays).toBe(9);
  });

  it("LATE-05 waiving the rest ends the count on the day of the waiver", async () => {
    const x = monthly().statement.id;
    goto(12);
    await recordOk(x, { amount: "100", rest: "OWED" });
    goto(15);
    await waiveOk(x);
    accrue(22);
    expect(fee(x)?.lateDays).toBe(5);
  });

  it("LATE-06 after an undone part payment the count is as if it never happened", async () => {
    const x = monthly().statement.id;
    goto(12);
    const id = await recordOk(x, { amount: "100", rest: "OWED" });
    goto(15);
    await reverse(id);
    accrue(20);
    expect(fee(x)?.lateDays).toBe(10);
  });

  it("LATE-07 days an undone payment had the statement reading Paid are not held against the member", async () => {
    const x = monthly().statement.id;
    goto(12);
    const id = await recordOk(x);
    goto(17);
    await reverse(id);
    accrue(22);
    const days = fee(x)!.lateDays;
    expect(days).toBeGreaterThanOrEqual(6); // 12 days late, about 5 of them reading Paid
    expect(days).toBeLessThanOrEqual(8);
  });

  it("LATE-08 overlapping paid intervals count once", async () => {
    const x = monthly().statement.id;
    goto(12);
    const a = await recordOk(x, { amount: "100", rest: "OWED" });
    const b = await recordOk(x);
    goto(17);
    await reverse(b);
    await reverse(a);
    accrue(22);
    const days = fee(x)!.lateDays;
    expect(days).toBeGreaterThanOrEqual(6);
    expect(days).toBeLessThanOrEqual(8);
  });

  it("LATE-09 a payment dated before the due day leaves no fee to carry, even one counted before it was recorded", async () => {
    const x = monthly().statement.id;
    accrue(14);
    expect(fee(x)?.amountMinor).toBe(4000);
    await recordOk(x, { date: "2026-12-09" });
    const next = new Date("2027-01-01T04:00:00Z");
    vi.setSystemTime(next);
    accruePenalties(db, next);
    generateStatements(db, { period: "2027-01", actorId: admin.id, now: next });
    const jan = statements().find((r) => r.period === "2027-01" && r.userId === ana.id)!;
    expect(jan).toMatchObject({ amountMinor: 30000, penaltyMinor: 0 });
  });

  it("LATE-10 a fee already carried to the next month stays after a part payment and its undo", async () => {
    const x = monthly().statement.id;
    const next = new Date("2027-01-01T04:00:00Z");
    vi.setSystemTime(next);
    markOverdue(db, next);
    accruePenalties(db, next);
    generateStatements(db, { period: "2027-01", actorId: admin.id, now: next });
    const jan = () => statements().find((r) => r.period === "2027-01" && r.userId === ana.id)!;
    const carried = jan().penaltyMinor;
    expect(carried).toBeGreaterThan(0);
    const id = await recordOk(x, { amount: "100", rest: "OWED" });
    await reverse(id);
    accruePenalties(db, next);
    expect(jan()).toMatchObject({ penaltyMinor: carried, amountMinor: 30000 + carried });
  });

  it("LATE-11 counting stops while a report for the rest is waiting", async () => {
    const x = monthly().statement.id;
    goto(12);
    await recordOk(x, { amount: "100", rest: "OWED" });
    goto(15);
    await submitOk(ana, x, { transactionDate: "2026-12-15T10:00" });
    accrue(20);
    expect(fee(x)?.lateDays ?? 0).toBeLessThanOrEqual(5);
  });
});

describe("late fees: dated payments and the jobs that carry fees", () => {
  const next = new Date("2027-01-01T04:00:00Z");
  const jan = () => statements().find((r) => r.period === "2027-01" && r.userId === ana.id)!;

  it("LATE-12 a back-dated payment undone at once: the statement hardly read Paid, so the days still count", async () => {
    const x = monthly().statement.id;
    goto(20);
    await reverse(await recordOk(x, { date: "2026-12-12" }));
    accrue(22);
    expect(fee(x)!.lateDays).toBeGreaterThanOrEqual(11);
  });

  it("LATE-13 the daily job alone does not carry a fee for a payment dated before the due day", async () => {
    const x = monthly().statement.id;
    accrue(14);
    await recordOk(x, { date: "2026-12-09" });
    vi.setSystemTime(next);
    reconcile(db, next);
    expect(jan()).toMatchObject({ amountMinor: 30000, penaltyMinor: 0 });
  });

  it("LATE-14 generating by hand, with no job run in between, carries the corrected fee", async () => {
    const x = monthly().statement.id;
    accrue(18);
    await recordOk(x, { date: "2026-12-12" });
    vi.setSystemTime(next);
    generateStatements(db, { period: "2027-01", actorId: admin.id, now: next });
    expect(jan()).toMatchObject({ amountMinor: 32000, penaltyMinor: 2000 });
  });
});

describe("what admins and members see after these actions", () => {
  it("VIEW-01 part paid with a report for more than the rest: waiting is at most the balance, received is money only", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    await submitOk(ana, x, { amountPesos: "250" });
    const inBill = getBillDetail(db, billId)!.rows.find((r) => r.id === x)!;
    expect(settlementTotals([inBill])).toMatchObject({ receivedMinor: 10000, awaitingMinor: 20000, outstandingMinor: 20000, waivedMinor: 0 });
    const listed = listStatements(db, {}).find((r) => r.id === x)!;
    expect(settlementTotals([listed])).toMatchObject({ receivedMinor: 10000, awaitingMinor: 20000 });
    expect(listPendingPayments(db)[0]).toMatchObject({ expectedMinor: 20000, submittedMinor: 25000, amountMatches: false });
    expect(listBills(db)[0]).toMatchObject({ outstandingMinor: 140000, paidCount: 0 });
    expect(getAdminOverview(db).outstandingMinor).toBe(140000);
  });

  it("VIEW-02 member dashboard: admin records, waivers and undos are never shown as the member's own report", async () => {
    const x = of(ana).id;
    const p = await recordOk(x, { amount: "100", rest: "OWED" });
    let dash = getMemberDashboard(db, ana.id);
    expect(dash.owing).toMatchObject({ totalMinor: 20000 });
    expect(dash.primary).toMatchObject({ id: x, outstandingMinor: 20000, receivedMinor: 10000 });
    expect(dash.activity.map((a) => a.kind)).toContain("payment_recorded");
    vi.setSystemTime(new Date(NOW.getTime() + 1000));
    const w = await waiveOk(x);
    vi.setSystemTime(new Date(NOW.getTime() + 2000));
    await reverse(w);
    await reverse(p);
    dash = getMemberDashboard(db, ana.id);
    const kinds = dash.activity.map((a) => a.kind);
    expect(kinds).toContain("payment_reversed");
    expect(kinds).not.toContain("payment_submitted");
    expect(kinds).not.toContain("payment_approved");
    expect(dash.owing).toMatchObject({ totalMinor: 30000 });
  });

  it("VIEW-03 verify history lists rows with no method or reference, waivers, and brings an undone old row to the top", async () => {
    const old = await recordOk(of(ana).id);
    vi.setSystemTime(new Date(NOW.getTime() + 1000));
    await recordOk(of(ben).id, { method: "CASH", amount: "100", rest: "OWED" });
    const w = await waiveOk(of(ben).id);
    expect(listReviewedPayments(db, 20).map((r) => r.id)).toEqual(expect.arrayContaining([old, w]));
    expect(listReviewedPayments(db, 20)).toHaveLength(3);
    expect(listPaymentsForUser(db, ben.id).find((r) => r.id === w)).toMatchObject({ amountMinor: 0, waivedMinor: 20000 });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await reverse(old);
    expect(listReviewedPayments(db, 1)[0]).toMatchObject({ id: old, status: "REVERSED", reversalReason: "recorded on the wrong person" });
  });

  it("VIEW-04 erasing a member leaves no payer name or admin note anywhere in the database", async () => {
    await recordOk(of(dee).id, { payerName: "Zelda Payer", notes: "Zelda sent it on Messenger" });
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, dee.id)).run();
    erasePersonalData(db, { userId: dee.id, actorId: admin.id });
    expect(JSON.stringify(state())).not.toMatch(/Zelda|dee@example/);
  });

  it("VIEW-05 a waiver id replayed after the waiver was undone is refused", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const first = await waive(x);
    await reverse(first.id);
    const before = state();
    expect((await run("VIEW-05", pay.waiveRestAction, first.fields)).error).toBeTruthy();
    expect(state()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("queued reminders and requests", () => {
  const reminderTypes = ["DUE_TOMORROW", "DUE_TODAY", "OVERDUE"];
  const reminders = (statementId: string) => mails().filter((m) => m.statementId === statementId && reminderTypes.includes(m.type));

  it("REM-01 a reminder queued before a part payment, a full payment or a report is skipped", async () => {
    const t = new Date("2027-01-10T01:00:00Z"); // due day, 09:00 Manila
    vi.setSystemTime(t);
    reconcile(db, t);
    const [a, b, c, d] = [ana, ben, ged, dee].map((u) => of(u).id);
    for (const x of [a, b, c, d]) expect(reminders(x)).toHaveLength(1);
    for (const x of [a, b, c, d]) expect(skipReason(db, reminders(x)[0])).toBeNull();
    await recordOk(a, { amount: "100", rest: "OWED" });
    await recordOk(b);
    await submitOk(ged, c);
    expect(skipReason(db, reminders(a)[0]), "amount no longer matches").toBeTruthy();
    expect(skipReason(db, reminders(b)[0]), "paid").toBeTruthy();
    expect(skipReason(db, reminders(c)[0]), "under verification").toBeTruthy();
    expect(skipReason(db, reminders(d)[0])).toBeNull();
  });

  it("REM-02 reminders for a partly paid statement say what is left of the total", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const t = new Date("2027-01-10T01:00:00Z");
    vi.setSystemTime(t);
    reconcile(db, t);
    const [m] = reminders(x);
    expect(skipReason(db, m)).toBeNull();
    const text = (await render(m)).text;
    expect(text).toContain("₱200.00 left of ₱300.00");
    expect(text).not.toMatch(/share is ₱200/i);
  });

  it("REM-03 Email request for a partly paid statement says what is left of the total", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    // The bill's own "ready" email has left: while one is still queued, a second is refused.
    db.update(s.emailLogs).set({ status: "SENT" }).run();
    const m = mails().length;
    expect((await run("request", stmtActions.remindStatementAction as never, { statementId: x })).error).toBeUndefined();
    const sent = mails().slice(m);
    expect(sent).toHaveLength(1);
    const text = (await render(sent[0])).text;
    expect(text).toContain("₱200.00 left of ₱300.00");
    expect(text).not.toMatch(/share is ₱200/i);
    expect(skipReason(db, sent[0])).toBeNull();
  });

  it("REM-05 the overdue reminder for a partly paid statement says what is left of the total", async () => {
    const x = of(ana).id;
    await recordOk(x, { amount: "100", rest: "OWED" });
    const t = new Date("2027-01-11T01:00:00Z");
    vi.setSystemTime(t);
    reconcile(db, t);
    const [m] = reminders(x);
    expect(m.type).toBe("OVERDUE");
    expect((await render(m)).text).toContain("₱200.00 left of ₱300.00");
    expect(skipReason(db, m)).toBeNull();
  });

  it("REM-04 no reminder for a statement settled by the admin; reminders resume after an undo", async () => {
    const x = of(ana).id;
    const id = await recordOk(x);
    const t = new Date("2027-01-10T01:00:00Z");
    vi.setSystemTime(t);
    reconcile(db, t);
    expect(reminders(x)).toHaveLength(0);
    await reverse(id);
    reconcile(db, t);
    expect(reminders(x)).toHaveLength(1);
    expect(skipReason(db, reminders(x)[0])).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("migration from the previous schema", () => {
  const T = Date.UTC(2026, 9, 1);
  const seedOld = () => {
    const old = openDb(":memory:");
    migrateDb(old, foldersUpTo(7));
    const sql = (q: string, ...p: unknown[]) => old.$client.prepare(q).run(...p);
    sql("insert into user (id, email, name, role) values ('adm', 'adm@example.com', 'Adm', 'ADMIN')");
    sql("insert into user (id, email, name, role) values ('ana', 'ana@example.com', 'Ana', 'MEMBER')");
    sql("insert into subscription (id, name, ref_prefix, fee_minor) values ('spot', 'Spotify', 'SPOT', 50000)");
    sql("insert into payment_method (id, kind, label) values ('gc', 'GCASH', 'GCash')");
    const cases: [string, string, number, string, number][] = [
      // id, statement status, outstanding, payment status, paid
      ["waived", "PAID", 0, "APPROVED", 30000],
      ["exact", "PAID", 0, "APPROVED", 50000],
      ["over", "PAID", 0, "APPROVED", 60000],
      ["declined", "UNPAID", 50000, "DECLINED", 100],
      ["pending", "UNDER_VERIFICATION", 50000, "PENDING", 20000],
    ];
    for (const [i, [id, status, out, pstatus, paid]] of cases.entries()) {
      sql(
        `insert into statement (id, reference, user_id, subscription_id, period, subscription_name, amount_minor, outstanding_minor, currency, issued_at, due_at, status)
         values (?, ?, 'ana', 'spot', ?, 'Spotify', 50000, ?, 'PHP', ?, ?, ?)`,
        id, `SPOT-${id}`, `2026-0${i + 1}`, out, T, T, status,
      );
      sql(
        `insert into payment (id, statement_id, user_id, destination_method_id, sending_app, amount_minor, transaction_ref, transaction_ref_norm, transaction_date, status, submitted_at, reviewed_by, reviewed_at)
         values (?, ?, 'ana', 'gc', 'Maya', ?, ?, ?, ?, ?, ?, ?, ?)`,
        `p-${id}`, id, paid, `REF ${id}`, `ref${id}`, T, pstatus, T, pstatus === "PENDING" ? null : "adm", pstatus === "PENDING" ? null : T,
      );
    }
    return old;
  };

  it("MIG-01 rows survive unchanged, only the old waiver is backfilled, indexes and foreign keys are intact", () => {
    const old = seedOld();
    const all = (q: string) => old.$client.prepare(q).all() as Record<string, unknown>[];
    const before = all("select * from payment order by id");
    migrateDb(old);
    const after = all("select * from payment order by id");
    expect(after).toHaveLength(before.length);
    for (const [i, was] of before.entries()) expect(after[i]).toMatchObject(was);
    expect(Object.fromEntries(after.map((r) => [r.id, r.waived_minor]))).toEqual({ "p-declined": 0, "p-exact": 0, "p-over": 0, "p-pending": 0, "p-waived": 20000 });
    for (const r of after) expect(r).toMatchObject({ source: "MEMBER", reported_minor: null, payer_name: null, reversed_at: null, reversed_by: null, reversal_reason: null });
    expect(all("pragma foreign_key_check")).toEqual([]);
    const indexes = all("select name, sql from sqlite_master where type = 'index' and tbl_name = 'payment' and sql is not null order by name");
    expect(indexes.map((r) => r.name)).toEqual(["payment_one_pending_per_statement", "payment_ref_idx", "payment_reference_in_use", "payment_statement_idx", "payment_status_idx"]);
    expect(String(indexes[0].sql)).toMatch(/WHERE.*PENDING/);
    expect(String(indexes[2].sql)).toMatch(/WHERE.*DECLINED.*REVERSED/);
  });

  it("MIG-02 undoing a migrated waived payment brings the full amount back, then it can be paid again", async () => {
    const old = seedOld();
    migrateDb(old);
    db = old;
    h.db = old;
    admin = db.select().from(s.users).where(eq(s.users.id, "adm")).get()!;
    signIn(admin);
    expect((await reverse("p-waived")).error).toBeUndefined();
    expect(st("waived")).toMatchObject({ status: "OVERDUE", outstandingMinor: 50000 });
    await recordOk("waived", { transactionRef: "REF waived" });
    expect(st("waived").status).toBe("PAID");
    expect((await reverse("p-over")).error).toBeUndefined();
    expect(st("over").outstandingMinor).toBe(50000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("sequence: outstanding = max(0, amount - received - waived), nothing appears or disappears", () => {
  it("SEQ-01 40 statements x 40 random actions against an independent ledger", async () => {
    let seed = 20261223;
    const rnd = (k: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % k;
    };
    const plan = db.insert(s.subscriptions).values({ name: "Seq", refPrefix: "SEQQ", feeMinor: 30000 }).returning().get();
    type Row = { amount: number; waived: number; status: string };
    const counts: Record<string, number> = {};

    for (let i = 0; i < 40; i++) {
      const x = db
        .insert(s.statements)
        .values({ reference: `SEQ-${i}`, userId: ana.id, subscriptionId: plan.id, period: `${2030 + i}-01`, subscriptionName: "Seq", amountMinor: 30000, outstandingMinor: 30000, currency: "PHP", issuedAt: NOW, dueAt: new Date(NOW.getTime() + (i % 2 ? -1 : 1) * 86_400_000 * 5) })
        .returning()
        .get().id;
      const book = new Map<string, Row>();
      const approved = () => [...book.values()].filter((r) => r.status === "APPROVED");
      const owed = () => Math.max(0, 30000 - approved().reduce((a, r) => a + r.amount + r.waived, 0));
      const pending = () => [...book].find(([, r]) => r.status === "PENDING");
      const trail: string[] = [];

      for (let step = 0; step < 40; step++) {
        vi.setSystemTime(new Date(NOW.getTime() + step * 1000));
        const op = ["record", "record", "waive", "reverse", "reverse", "submit", "approve", "decline"][rnd(8)];
        const out = owed();
        const before = rows(x);
        let ok = false;
        let allowed = false;
        if (op === "record") {
          const amount = rnd(5) === 0 ? out + 100 * (1 + rnd(50)) : rnd(3) === 0 ? out : 100 * (1 + rnd(Math.max(1, out / 100)));
          const rest = ["OWED", "WAIVE"][rnd(2)];
          allowed = !pending() && out > 0 && amount > 0;
          const r = await record(x, { amount: pesos(amount), expectedOutstandingMinor: String(out), rest, reason: "random walk" });
          ok = !r.error;
          if (ok) book.set(r.id, { amount, waived: rest === "WAIVE" && amount < out ? out - amount : 0, status: "APPROVED" });
          trail.push(`record ${amount}/${rest}`);
        } else if (op === "waive") {
          allowed = !pending() && out > 0 && approved().some((r) => r.amount > 0);
          const r = await waive(x, { expectedOutstandingMinor: String(out) });
          ok = !r.error;
          if (ok) book.set(r.id, { amount: 0, waived: out, status: "APPROVED" });
          trail.push("waive");
        } else if (op === "reverse") {
          const ids = [...book].filter(([, r]) => r.status === "APPROVED");
          if (!ids.length) continue;
          const [id, target] = ids[rnd(ids.length)];
          const otherMoney = approved().some((r) => r !== target && r.amount > 0);
          const waiverStands = approved().some((r) => r !== target && r.amount === 0 && r.waived > 0);
          allowed = !pending() && !(target.amount > 0 && !otherMoney && waiverStands);
          ok = !(await reverse(id)).error;
          if (ok) target.status = "REVERSED";
          trail.push(`reverse ${target.amount}+${target.waived}`);
        } else if (op === "submit") {
          if (i % 2 === 0 && st(x).status === "OVERDUE") continue;
          const amount = (rnd(2) ? out : 100 * (1 + rnd(400))) || 100;
          allowed = !pending() && out > 0;
          const r = await submit(ana, x, { amountPesos: pesos(amount) });
          ok = !r.result;
          if (ok) book.set(r.payment!.id, { amount, waived: 0, status: "PENDING" });
          trail.push(`submit ${amount}`);
        } else {
          const p = pending();
          if (!p) continue;
          const [id, target] = p;
          allowed = true;
          if (op === "decline") {
            ok = !(await decline(id)).error;
            if (ok) target.status = "DECLINED";
            trail.push("decline");
          } else {
            const amount = rnd(2) ? target.amount : 100 * (1 + rnd(400));
            const rest = ["OWED", "WAIVE"][rnd(2)];
            ok = !(await approve(id, { amount: pesos(amount), rest, adjustmentNote: "random walk" })).error;
            if (ok) Object.assign(target, { amount, waived: rest === "WAIVE" && amount < out ? out - amount : 0, status: "APPROVED" });
            trail.push(`approve ${amount}/${rest}`);
          }
        }
        const where = `statement ${i} step ${step} [${trail.join(", ")}]`;
        expect(ok, `${where}: accepted=${ok}, contract says ${allowed}`).toBe(allowed);
        if (!ok) expect(rows(x), where).toEqual(before);
        else counts[op] = (counts[op] ?? 0) + 1;
        const real = Object.fromEntries(rows(x).map((r) => [r.id, { amount: r.amountMinor, waived: r.waivedMinor, status: r.status }]));
        expect(real, where).toEqual(Object.fromEntries(book));
        expect(st(x).outstandingMinor, where).toBe(owed());
      }
    }
    for (const op of ["record", "waive", "reverse", "submit", "approve", "decline"]) expect(counts[op] ?? 0, `${op} exercised`).toBeGreaterThan(20);
  }, 120_000);
});
