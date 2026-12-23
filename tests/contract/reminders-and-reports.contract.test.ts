// Golden contract for Slice 3: docs/contracts/reminders-and-reports.md.
// Only Next's edges, the auth cookie reader and the SMTP hand-off are replaced; the queue worker is the real one.
import { and, eq } from "drizzle-orm";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  Object.assign(process.env, {
    AUTH_SECRET: "contract-reminders-reports-secret-0123456789",
    APP_URL: "http://localhost:3300",
    ADMIN_EMAIL: "admin@e2e.test",
    NODE_ENV: "test",
  });
  return {
    db: null as unknown,
    user: null as Record<string, unknown> | null,
    ip: 0,
    sent: [] as { to: string; subject: string; html: string; text: string }[],
    failMail: false,
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/server/db/client", async (original) => ({ ...(await original<object>()), getDb: () => h.db }));
vi.mock("@/server/auth/config", () => ({ auth: async () => (h.user ? { user: h.user } : null) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": `10.9.${Math.floor(h.ip / 250)}.${h.ip % 250}` }) }));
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
    useRouter: () => ({ push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} }),
    usePathname: () => "/",
    useSearchParams: () => new URLSearchParams(),
  };
});
vi.mock("@/components/page-transition", () => ({ PageTransition: ({ children }: { children: unknown }) => children }));
vi.mock("@/server/email/transport", async (original) => ({
  ...(await original<object>()),
  sendMail: async (mail: { to: string; subject: string; html: string; text: string }) => {
    if (h.failMail) throw new Error("SMTP down");
    h.sent.push(mail);
  },
}));
vi.mock("@/server/email/worker", async (original) => ({ ...(await original<object>()), kickEmailQueue: () => {} }));

import { placeholderEmail } from "@/lib/guest";
import { shareMessage } from "@/lib/share-message";
import { markOverdue } from "@/server/billing/statements";
import { generateStatements } from "@/server/billing/generate";
import { createBill } from "@/server/bills";
import { type Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { runEmailQueue } from "@/server/email/worker";
import { reconcile } from "@/server/jobs/reconcile";
import { erasePersonalData } from "@/server/members/erase";
import { getAcknowledgment, getSharedAcknowledgment } from "@/server/payments/acknowledgment";
import { listWhoStillOwes } from "@/server/reminders/owes";
import { rotateShareLink, shareToken, verifyShareToken } from "@/server/share/token";
import { createTestDb } from "../helpers/db";

const pay = await import("@/app/admin/payments/actions");
const stmt = await import("@/app/admin/statements/actions");
const bill = await import("@/app/admin/ambag/actions");
const emails = await import("@/app/admin/notifications/actions");
const memberActions = await import("@/app/(member)/pay/[statementId]/actions");
const shareActions = await import("@/app/s/[token]/actions");
const ackPage = (await import("@/app/(member)/payments/[id]/page")).default;
const sharedAckPage = (await import("@/app/s/[token]/payments/[id]/page")).default;
const ambagPage = (await import("@/app/admin/ambag/[id]/page")).default;
const statementsPage = (await import("@/app/admin/statements/page")).default;
const { PaymentAcknowledgment } = await import("@/components/payment-acknowledgment");

vi.setConfig({ testTimeout: 30_000 });

const DEADLINE_MS = 15_000;
/** Races an awaited call against a deadline that names the scenario. */
const within = <T>(scenario: string, work: Promise<T> | T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    Promise.resolve(work),
    new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`DEADLINE ${DEADLINE_MS}ms: ${scenario}`)), DEADLINE_MS))),
  ]).finally(() => clearTimeout(timer));
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 14:10 in Manila on Dec 23, 2026. */
const NOW = new Date("2026-12-23T06:10:00Z");
const DUE = "2027-01-10";
const APP = "http://localhost:3300";
const DISCLAIMER = "not an official bank receipt or tax document";

type User = typeof s.users.$inferSelect;
type Statement = typeof s.statements.$inferSelect;
let db: Db;
let admin: User, ana: User, ben: User, gus: User, ged: User, gia: User, dee: User;
let gcash: typeof s.paymentMethods.$inferSelect;
let maya: typeof s.paymentMethods.$inferSelect;

const signIn = (u: User | null, over: Record<string, unknown> = {}) => {
  h.user = u ? { id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, ...over } : null;
};
const addUser = (email: string, name: string, extra: Partial<typeof s.users.$inferInsert> = {}) =>
  db.insert(s.users).values({ email, name, ...extra }).returning().get();
const addGuest = (name: string, email?: string) => {
  const g = addUser(email ?? `tmp-${name}@guests.invalid`, name, { isGuest: true });
  return email ? g : db.update(s.users).set({ email: placeholderEmail(g.id) }).where(eq(s.users.id, g.id)).returning().get();
};
const setUser = (u: User, values: Partial<typeof s.users.$inferInsert>) => db.update(s.users).set(values).where(eq(s.users.id, u.id)).run();

let billSeq = 0;
/** One ambag splitting `each` centavos per person. */
function mkBill(title: string, people: User[], due = DUE, each = 30000): string {
  const billId = `bill-contract-s3-${String(++billSeq).padStart(2, "0")}`;
  // A past due day can only be reached the real way: the ambag was made before it.
  const present = Date.now();
  vi.setSystemTime(new Date(Math.min(present, Date.parse(`${due}T00:00:00Z`) - DAY)));
  const made = createBill(db, {
    billId,
    title,
    note: "",
    dueDate: due,
    split: { v: 1, method: "EQUAL", totalMinor: each * people.length, participants: people.map((p) => p.id) },
    actorId: admin.id,
    now: new Date(),
  });
  vi.setSystemTime(new Date(present));
  if (!made.ok) throw new Error(`bill: ${JSON.stringify(made)}`);
  return billId;
}
const of = (u: User, billId: string): Statement => db.select().from(s.statements).where(and(eq(s.statements.billId, billId), eq(s.statements.userId, u.id))).get()!;
const st = (id: string): Statement => db.select().from(s.statements).where(eq(s.statements.id, id)).get()!;
const rows = (statementId?: string) => db.select().from(s.payments).all().filter((p) => !statementId || p.statementId === statementId);
const mails = (type?: string) => db.select().from(s.emailLogs).all().filter((e) => !type || e.type === type);
const audits = (action?: string) => db.select().from(s.auditLogs).all().filter((a) => !action || a.action === action);
const snapshot = () => ({
  statements: db.select().from(s.statements).all(),
  payments: rows(),
  mails: mails(),
  audits: audits(),
  users: db.select().from(s.users).all(),
});

/** Forget every queued mail: as if nobody had ever been emailed. */
const quiet = () => {
  db.delete(s.emailLogs).run();
  db.update(s.statements).set({ lastEmailedAt: null, lastMessagedAt: null }).run();
  h.sent = [];
};
/** Runs the real queue until nothing more is due. */
async function drain() {
  for (let i = 0; i < 20; i++) {
    const r = await within("drain the email queue", runEmailQueue());
    if (r.sent + r.failed + r.retrying + r.skipped === 0) return;
  }
  throw new Error("queue never drained");
}
const sentTo = (address: string) => h.sent.filter((m) => m.to === address);
const tokensIn = (text: string) => [...new Set([...text.matchAll(/\/s\/([A-Za-z0-9._-]+)/g)].map((m) => m[1].replace(/\.$/, "")))];
const linkOf = (x: Statement) => `${APP}/s/${shareToken(st(x.id))}`;
const overdueNow = () => markOverdue(db, new Date());
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
type State = { error?: string; message?: string; errors?: Record<string, string> };
const act = (name: string, action: (p: never, f: FormData) => Promise<State>, fields: Record<string, string> = {}) =>
  within(name, action({} as never, form(fields)));

const remindCard = (x: Statement) => act("remindStatementAction", stmt.remindStatementAction, { statementId: x.id });
const remindPersonA = (u: User) => act("remindPersonAction", stmt.remindPersonAction, { userId: u.id });
const remindBillA = (billId: string) => act("remindBillAction", stmt.remindBillAction, { billId });
const remindOverdueA = () => within("remindOverdueAction", stmt.remindOverdueAction() as Promise<State>);
const messaged = (ids: unknown) => within("markMessagedAction", stmt.markMessagedAction(ids as string[]));
const guestEmail = (u: User, email: string, x: Statement) =>
  act("addGuestEmailAction", bill.addGuestEmailAction, { userId: u.id, email, statementId: x.id, billId: x.billId ?? "" });
const resend = (emailId: string) => act("resendEmailAction", emails.resendEmailAction, { emailId });
/** What the person reads back from a single reminder, whichever field carries it. */
const said = (r: State) => r.error ?? r.message;

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const pesos = (minor: number) => (minor / 100).toFixed(2);

const record = async (x: Statement, over: Record<string, string> = {}) => {
  const out = st(x.id).outstandingMinor;
  const id = uid();
  const r = await act("recordPaymentAction", pay.recordPaymentAction, {
    id, statementId: x.id, expectedOutstandingMinor: String(out), amount: pesos(out), rest: "", reason: "", method: "", date: "", transactionRef: "", payerName: "", notes: "", ...over,
  });
  expect(r.error, `record ${JSON.stringify(over)}`).toBeUndefined();
  return id;
};
const waive = async (x: Statement) => {
  const r = await act("waiveRestAction", pay.waiveRestAction, { id: uid(), statementId: x.id, expectedOutstandingMinor: String(st(x.id).outstandingMinor), reason: "agreed to forgive" });
  expect(r.error, "waive").toBeUndefined();
};
const approve = async (paymentId: string, over: Record<string, string> = {}) => {
  const r = await act("approvePaymentAction", pay.approvePaymentAction, { paymentId, ...over });
  expect(r.error, "approve").toBeUndefined();
};
const decline = async (paymentId: string) => {
  const r = await act("declinePaymentAction", pay.declinePaymentAction, { paymentId, reason: "cannot find it" });
  expect(r.error, "decline").toBeUndefined();
};
const reverse = async (paymentId: string) => {
  const r = await act("reversePaymentAction", pay.reversePaymentAction, { paymentId, reason: "recorded on the wrong person" });
  expect(r.error, "reverse").toBeUndefined();
};
const cancelBill = async (billId: string) => {
  await expect(act("cancelBillAction", bill.cancelBillAction, { billId, reason: "trip is off" })).rejects.toThrow(`REDIRECT:/admin/ambag/${billId}`);
};

let ref = 0;
const reportFields = (statementId: string, over: Record<string, string> = {}): Record<string, string> => ({
  statementId,
  destinationMethodId: gcash.id,
  sendingAppChoice: "Maya",
  amountPesos: pesos(st(statementId)?.outstandingMinor || 30000),
  transactionRef: `REF-S3-${1000 + ++ref}`,
  transactionDate: "2026-12-23T10:00",
  notes: "",
  expectedRevision: "0",
  ...over,
});
interface Report {
  /** True when the action redirected to its success page. */
  ok: boolean;
  state?: State;
}
const report = async (u: User | null, fields: Record<string, string>): Promise<Report> => {
  const before = h.user;
  signIn(u);
  try {
    const state = await act("submitPaymentAction", memberActions.submitPaymentAction as never, fields);
    return { ok: false, state };
  } catch (e) {
    if (!(e as Error).message.startsWith("REDIRECT:/payments?sent=1")) throw e;
    return { ok: true };
  } finally {
    h.user = before;
  }
};
const reportShared = async (x: Statement, fields: Record<string, string>): Promise<Report> => {
  const before = h.user;
  h.user = null;
  h.ip++;
  const token = shareToken(st(x.id));
  try {
    const state = (await within("submitSharedPaymentAction", shareActions.submitSharedPaymentAction(token, {}, form(fields)))) as State;
    return { ok: false, state };
  } catch (e) {
    if (!(e as Error).message.startsWith(`REDIRECT:/s/${token}?sent=1`)) throw e;
    return { ok: true };
  } finally {
    h.user = before;
  }
};
/** A member report that must succeed; returns the payment id. */
const reportOk = async (u: User, x: Statement, over: Record<string, string> = {}) => {
  const id = over.submissionId ?? uid();
  const r = await report(u, reportFields(x.id, { submissionId: id, ...over }));
  expect(r, "member report").toEqual({ ok: true });
  return id;
};

/** Every string anywhere in an element tree, without rendering it. */
function strings(node: unknown, seen = new Set<unknown>()): string[] {
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object" || seen.has(node)) return [];
  seen.add(node);
  const values = Array.isArray(node) ? node : "props" in (node as object) ? Object.values((node as ReactElement<object>).props as object) : Object.values(node);
  return values.flatMap((v) => strings(v, seen));
}
const html = (element: unknown) => renderToStaticMarkup(createElement("div", null, element as ReactElement));
const plain = (markup: string) => markup.replace(/<style>.*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const ambag = async (billId: string) => within("ambag page", ambagPage({ params: Promise.resolve({ id: billId }), searchParams: Promise.resolve({}) } as never));
/** The messages the ambag page offers to copy or share. */
const cardMessages = async (billId: string) => [...new Set(strings(await ambag(billId)).filter((t) => t.startsWith("Hi ")))];
const memberAck = (paymentId: string) => within("acknowledgment page", ackPage({ params: Promise.resolve({ id: paymentId }) } as never));
const sharedAck = (token: string, paymentId: string) => {
  h.ip++;
  return within("shared acknowledgment page", sharedAckPage({ params: Promise.resolve({ token, id: paymentId }) } as never));
};
const owes = () => listWhoStillOwes(db, { appUrl: APP, now: new Date() });
const debtor = (u: User) => owes().find((d) => d.userId === u.id)!;
const messageFor = (u: User) => shareMessage({ name: u.name!, isGuest: u.isGuest, dashboardLink: `${APP}/dashboard` }, debtor(u).statements, new Date());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  db = createTestDb();
  h.db = db;
  h.sent = [];
  h.failMail = false;
  n = 0;
  ref = 0;
  billSeq = 0;
  admin = addUser("admin@example.com", "Admin", { role: "ADMIN" });
  ana = addUser("ana@example.com", "Ana Reyes");
  ben = addUser("ben@example.com", "Ben Cruz");
  gus = addGuest("Gus");
  ged = addGuest("Ged", "ged@example.com");
  gia = addGuest("Gia", "gia@example.com");
  dee = addUser("dee@example.com", "Dee Santos");
  gcash = db.insert(s.paymentMethods).values({ kind: "GCASH", label: "GCash", accountName: "K", accountNumber: "0917", isActive: true }).returning().get();
  maya = db.insert(s.paymentMethods).values({ kind: "MAYA", label: "Maya", accountName: "K", accountNumber: "0918", isActive: true }).returning().get();
  signIn(admin);
});

afterEach(() => {
  h.user = null;
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------------------------
describe("authorization of every admin action", () => {
  type Ctx = { billId: string; x: Statement; g: Statement; emailId: string };
  const setup = async (): Promise<Ctx> => {
    const billId = mkBill("Beach trip", [ana, ged, gus], "2026-12-20");
    overdueNow();
    quiet();
    expect((await remindCard(of(ana, billId))).error).toBeUndefined();
    await drain();
    const emailId = mails()[0].id;
    later(2 * DAY);
    h.sent = [];
    return { billId, x: of(ana, billId), g: of(gus, billId), emailId };
  };
  const actions: [string, (c: Ctx) => Promise<unknown>, boolean][] = [
    ["remindPersonAction", () => remindPersonA(ana), true],
    ["remindBillAction", (c) => remindBillA(c.billId), true],
    ["remindOverdueAction", () => remindOverdueA(), true],
    ["markMessagedAction", (c) => messaged([c.x.id]), true],
    ["remindStatementAction", (c) => remindCard(c.x), true],
    ["addGuestEmailAction", (c) => guestEmail(gus, "gus@example.com", c.g), true],
    ["resendEmailAction", (c) => resend(c.emailId), false],
  ];

  for (const [name, call, checksDbRole] of actions) {
    it(`AUTH-${name}: signed out goes to sign-in, a member gets not found, nothing changes; an admin works`, async () => {
      const c = await setup();
      const before = snapshot();
      for (const [who, session, expected] of [
        ["signed out", null, /^REDIRECT:\/login/],
        ["member", ana, /^NOT_FOUND:/],
      ] as const) {
        signIn(session);
        await expect(within(who, call(c)), who).rejects.toThrow(expected);
      }
      signIn(admin, { isActive: false });
      await expect(within("deactivated admin", call(c))).rejects.toThrow(/^REDIRECT:\/login/);
      expect(snapshot()).toEqual(before);
      if (checksDbRole) {
        setUser(admin, { role: "MEMBER" });
        signIn(admin); // the cookie still says ADMIN
        const demoted = snapshot();
        await call(c).catch(() => undefined);
        expect(snapshot(), "an admin demoted since signing in writes nothing").toEqual(demoted);
        setUser(admin, { role: "ADMIN" });
      }
      signIn(admin);
      const start = snapshot();
      await call(c);
      expect(snapshot(), "the admin's call has an effect").not.toEqual(start);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
describe("remindPersonAction", () => {
  it("RP-01 one email lists everything they owe; row holds ids only; sent marks both and audits each", async () => {
    const a = mkBill("Beach trip", [ana, ben]);
    const b = mkBill("Dinner", [ana, ben]);
    quiet();
    const r = await remindPersonA(ana);
    expect(r.error).toBeUndefined();
    expect(mails()).toHaveLength(1);
    const row = mails()[0];
    expect(row).toMatchObject({ type: "REMINDER", toEmail: "ana@example.com", statementId: null, userId: ana.id });
    expect(row.payload).not.toMatch(/₱|\/s\/|Beach|300\.00/);
    for (const x of [of(ana, a), of(ana, b)]) expect(row.payload).toContain(x.id);
    for (const x of [of(ana, a), of(ana, b)]) expect(st(x.id).lastEmailedAt, "not before it is sent").toBeNull();
    expect(audits("statement.reminded").map((x) => x.entityId).sort()).toEqual([of(ana, a).id, of(ana, b).id].sort());
    await drain();
    const [mail] = h.sent;
    expect(mail.subject).toBe("Still to pay on Ambagan");
    expect(mail.text).toMatch(/still to pay/i);
    expect(mail.text).toContain("Beach trip");
    expect(mail.text).toContain("Dinner");
    expect(mail.text).toContain("₱300.00");
    expect(mail.text).toContain(`${APP}/dashboard`);
    expect(mail.text + mail.html).not.toContain("/s/");
    expect(mail.text).not.toContain("Ben");
    for (const x of [of(ana, a), of(ana, b)]) expect(st(x.id).lastEmailedAt).toEqual(NOW);
    for (const x of [of(ben, a), of(ben, b)]) expect(st(x.id).lastEmailedAt).toBeNull();
  });

  it("RP-02 pressed again after it was sent: says when the next one is allowed, sends nothing", async () => {
    mkBill("Beach trip", [ana]);
    quiet();
    await remindPersonA(ana);
    await drain();
    const before = snapshot();
    expect(said(await remindPersonA(ana))).toBe("Emailed in the last 24 hours. You can send again after Dec 24, 2:10 PM.");
    expect(snapshot()).toEqual(before);
  });

  it("RP-03 pressed again while it waits to go out: already on its way, one email", async () => {
    mkBill("Beach trip", [ana]);
    quiet();
    await remindPersonA(ana);
    const before = snapshot();
    expect(said(await remindPersonA(ana))).toBe("An email is already on its way.");
    expect(snapshot()).toEqual(before);
    await drain();
    expect(h.sent).toHaveLength(1);
  });

  it("RP-04 the wait: 23:59 refused, 24:01 sent", async () => {
    mkBill("Beach trip", [ana]);
    mkBill("Dinner", [ana]);
    quiet();
    await remindPersonA(ana);
    await drain();
    at("2026-12-24T06:09:00Z");
    await remindPersonA(ana);
    expect(mails()).toHaveLength(1);
    at("2026-12-24T06:11:00Z");
    await remindPersonA(ana);
    expect(mails()).toHaveLength(2);
    await drain();
    expect(h.sent).toHaveLength(2);
  });

  it("RP-05 the wait is per bill: a fresh debt still goes, and the one email lists everything", async () => {
    const a = mkBill("Beach trip", [ana]);
    quiet();
    await remindPersonA(ana);
    await drain();
    later(HOUR);
    const b = mkBill("Dinner", [ana]);
    db.delete(s.emailLogs).run();
    h.sent = [];
    expect((await remindPersonA(ana)).error).toBeUndefined();
    await drain();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).toContain("Beach trip");
    expect(h.sent[0].text).toContain("Dinner");
    expect(st(of(ana, a).id).lastEmailedAt).toEqual(new Date());
    expect(st(of(ana, b).id).lastEmailedAt).toEqual(new Date());
  });

  it("RP-06 every owed statement already waiting or on its way: nothing sent", async () => {
    const a = mkBill("Beach trip", [ana]);
    quiet();
    await remindCard(of(ana, a));
    await drain();
    const b = mkBill("Dinner", [ana]); // its new-statement email is queued, not sent
    const before = snapshot();
    expect(said(await remindPersonA(ana))).toMatch(/24 hours|on its way/);
    expect(snapshot()).toEqual(before);
    expect(st(of(ana, b).id).lastEmailedAt).toBeNull();
  });

  it("RP-07 settled, waiting and cancelled statements are left out; nothing left means nothing sent", async () => {
    const paid = mkBill("Paid one", [ana]);
    const waiting = mkBill("Waiting one", [ana]);
    const gone = mkBill("Cancelled one", [ana]);
    const owed = mkBill("Owed one", [ana]);
    await record(of(ana, paid));
    await reportOk(ana, of(ana, waiting));
    await cancelBill(gone);
    quiet();
    await remindPersonA(ana);
    await drain();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).toContain("Owed one");
    expect(h.sent[0].text).not.toMatch(/Paid one|Waiting one|Cancelled one/);
    await record(of(ana, owed));
    quiet();
    const before = snapshot();
    const r = await remindPersonA(ana);
    expect(r.message ?? "").not.toMatch(/^Emailed to/);
    expect(snapshot()).toEqual(before);
  });

  it("RP-08 no email, deactivated, unknown and blank ids: nothing queued, nothing marked, nothing audited", async () => {
    mkBill("Beach trip", [gus, dee]);
    setUser(dee, { isActive: false });
    quiet();
    const before = snapshot();
    expect(said(await remindPersonA(gus))).toMatch(/email/i);
    await remindPersonA(dee);
    for (const userId of ["", "nope", "' OR 1=1 --", "x".repeat(100_000)]) await act("hostile userId", stmt.remindPersonAction, { userId });
    await act("missing userId", stmt.remindPersonAction, {});
    expect(snapshot()).toEqual(before);
  });

  it("RP-09 two presses at once send one email", async () => {
    mkBill("Beach trip", [ana]);
    mkBill("Dinner", [ana]);
    quiet();
    await within("RP-09", Promise.all([remindPersonA(ana), remindPersonA(ana)]));
    expect(mails()).toHaveLength(1);
    await drain();
    expect(h.sent).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("remindStatementAction (Email reminder on the ambag card)", () => {
  it("SR-01 never emailed and not overdue keeps 'Your ambag is ready', to the person with their own link", async () => {
    const b = mkBill("Beach trip", [ged, gia]);
    quiet();
    expect((await remindCard(of(ged, b))).error).toBeUndefined();
    expect(mails().map((m) => m.type)).toEqual(["SOA_GENERATED"]);
    expect(mails()[0].payload).not.toContain(shareToken(of(ged, b)));
    await drain();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].to).toBe("ged@example.com");
    expect(tokensIn(h.sent[0].text + h.sent[0].html)).toEqual([shareToken(of(ged, b))]);
    expect(st(of(ged, b).id).lastEmailedAt).toEqual(NOW);
    expect(audits("statement.reminded").map((a) => a.entityId)).toEqual([of(ged, b).id]);
  });

  it("SR-02 overdue uses the overdue wording", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-19");
    overdueNow();
    quiet();
    await remindCard(of(ana, b));
    expect(mails().map((m) => m.type)).toEqual(["OVERDUE"]);
    await drain();
    expect(st(of(ana, b).id).lastEmailedAt).toEqual(NOW);
  });

  it("SR-03 not overdue and emailed before: a REMINDER with one line", async () => {
    const b = mkBill("Beach trip", [ana]);
    await drain();
    later(25 * HOUR);
    h.sent = [];
    await remindCard(of(ana, b));
    expect(mails("REMINDER")).toHaveLength(1);
    await drain();
    expect(h.sent[0].text).toContain("Beach trip");
    expect(h.sent[0].text).not.toMatch(/is ready/i);
  });

  it("SR-04 the wait at 23:59 and 24:01, per bill", async () => {
    const a = mkBill("Beach trip", [ana]);
    const b = mkBill("Dinner", [ana]);
    quiet();
    await remindCard(of(ana, a));
    await drain();
    at("2026-12-24T06:09:00Z");
    expect(said(await remindCard(of(ana, a)))).toBe("Emailed in the last 24 hours. You can send again after Dec 24, 2:10 PM.");
    expect(mails()).toHaveLength(1);
    await remindCard(of(ana, b));
    expect(mails(), "another bill is not blocked").toHaveLength(2);
    at("2026-12-24T06:11:00Z");
    await remindCard(of(ana, a));
    expect(mails()).toHaveLength(3);
  });

  it("SR-05 double press, at once and in turn, is one email", async () => {
    const b = mkBill("Beach trip", [ana]);
    quiet();
    await within("SR-05", Promise.all([remindCard(of(ana, b)), remindCard(of(ana, b))]));
    expect(said(await remindCard(of(ana, b)))).toBe("An email is already on its way.");
    expect(mails()).toHaveLength(1);
    expect(audits("statement.reminded")).toHaveLength(1);
  });

  it("SR-06 paid, waiting, cancelled, deactivated, no email, unknown: nothing queued, no 'Emailed to', no audit", async () => {
    const b = mkBill("Beach trip", [ana, ben, gus, dee]);
    const gone = mkBill("Gone", [ana]);
    await record(of(ana, b));
    await reportOk(ben, of(ben, b));
    await cancelBill(gone);
    setUser(dee, { isActive: false });
    quiet();
    const before = snapshot();
    for (const x of [of(ana, b), of(ben, b), of(ana, gone), of(dee, b), of(gus, b)]) {
      const r = await remindCard(x);
      expect(r.message ?? "", x.status).not.toMatch(/Emailed to/i);
    }
    for (const statementId of ["", "nope", "x".repeat(100_000)]) {
      expect((await act("unknown", stmt.remindStatementAction, { statementId })).error).toBeTruthy();
    }
    expect(snapshot()).toEqual(before);
  });

  it("SR-07 a send that fails for good leaves no 'Emailed' date and can be pressed again", async () => {
    const b = mkBill("Beach trip", [ana]);
    quiet();
    h.failMail = true;
    await remindCard(of(ana, b));
    for (let i = 0; i < 6; i++) {
      await drain();
      later(3 * HOUR);
    }
    expect(mails()[0].status).toBe("FAILED");
    expect(st(of(ana, b).id).lastEmailedAt).toBeNull();
    h.failMail = false;
    await remindCard(of(ana, b));
    await drain();
    expect(h.sent).toHaveLength(1);
    expect(st(of(ana, b).id).lastEmailedAt).toEqual(new Date());
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("remindBillAction", () => {
  const setup = async () => {
    const b = mkBill("Beach trip", [ana, ben, gus, ged, gia, dee]);
    quiet();
    await remindCard(of(ben, b));
    await drain();
    await record(of(gia, b)); // settled: not counted at all
    setUser(dee, { isActive: false });
    db.delete(s.emailLogs).run();
    h.sent = [];
    later(HOUR);
    return b;
  };

  it("RB-01 mixed bill: emails who can be, says how many and why were skipped", async () => {
    const b = await setup();
    const r = await remindBillA(b);
    expect(r.message).toMatch(/^Emailed 2\. Skipped 3: /);
    expect(r.message).toContain("1 emailed in the last 24 hours");
    expect(r.message).toContain("1 has no email");
    expect(r.message).toMatch(/deactivated/i);
    expect(mails().map((m) => m.toEmail).sort()).toEqual(["ana@example.com", "ged@example.com"]);
    await drain();
    expect(tokensIn(sentTo("ged@example.com")[0].text)).toEqual([shareToken(of(ged, b))]);
    for (const who of [gus, dee, gia]) expect(st(of(who, b).id).lastEmailedAt).toBeNull();
  });

  it("RB-02 only this ambag's share is listed, even for someone who owes more", async () => {
    const other = mkBill("Older dinner", [ana], "2026-12-01", 99900);
    const b = mkBill("Beach trip", [ana, ben]);
    overdueNow();
    quiet();
    await remindBillA(b);
    await drain();
    const mine = sentTo("ana@example.com");
    expect(mine).toHaveLength(1);
    expect(mine[0].text).toContain("Beach trip");
    expect(mine[0].text).not.toMatch(/Older dinner|999\.00/);
    expect(st(of(ana, other).id).lastEmailedAt).toBeNull();
  });

  it("RB-03 double press, at once and then again: one email each", async () => {
    const b = mkBill("Beach trip", [ana, ben]);
    quiet();
    await within("RB-03", Promise.all([remindBillA(b), remindBillA(b)]));
    const again = await remindBillA(b);
    expect(again.message).toMatch(/^Emailed 0|Skipped 2|on its way/);
    expect(mails()).toHaveLength(2);
    await drain();
    expect(h.sent).toHaveLength(2);
  });

  it("RB-04 unknown, blank, cancelled and huge bill ids send nothing", async () => {
    const b = mkBill("Beach trip", [ana]);
    await cancelBill(b);
    quiet();
    const before = snapshot();
    for (const billId of ["", "nope", "x".repeat(100_000), "' OR 1=1 --", b]) {
      const r = await remindBillA(billId);
      expect(r.message ?? "", billId.slice(0, 20)).not.toMatch(/Emailed [1-9]/);
    }
    expect(snapshot()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("remindOverdueAction", () => {
  const setup = () => {
    mkBill("Old debt", [ana, gus, ged], "2026-12-01");
    mkBill("Future one", [ana, ben]);
    overdueNow();
    quiet();
  };

  it("RO-01 everyone with something overdue gets all they owe in one email, overdue first; others none", async () => {
    setup();
    const r = await remindOverdueA();
    expect(r.message).toMatch(/^Emailed 2\. Skipped 1: 1 has no email/);
    expect(mails().map((m) => m.toEmail).sort()).toEqual(["ana@example.com", "ged@example.com"]);
    await drain();
    const mine = sentTo("ana@example.com")[0];
    expect(mine.text.indexOf("Old debt")).toBeGreaterThan(-1);
    expect(mine.text.indexOf("Old debt")).toBeLessThan(mine.text.indexOf("Future one"));
    expect(mine.text).toMatch(/was due/);
    expect(sentTo("ben@example.com")).toEqual([]);
  });

  it("RO-02 double press at once: one email per person", async () => {
    setup();
    await within("RO-02", Promise.all([remindOverdueA(), remindOverdueA()]));
    await drain();
    expect(h.sent).toHaveLength(2);
  });

  it("RO-03 nobody overdue: nothing queued", async () => {
    mkBill("Future one", [ana, ben]);
    quiet();
    const before = snapshot();
    const r = await remindOverdueA();
    expect(r.message ?? "").not.toMatch(/Emailed [1-9]/);
    expect(snapshot()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("markMessagedAction", () => {
  it("MM-01 marks every unpaid or overdue statement listed, across one message, and never an email date", async () => {
    const a = mkBill("Beach trip", [ana], "2026-12-19");
    const b = mkBill("Dinner", [ana]);
    overdueNow();
    quiet();
    expect(await messaged([of(ana, a).id, of(ana, b).id])).toEqual({ ok: true });
    for (const x of [of(ana, a), of(ana, b)]) expect(st(x.id)).toMatchObject({ lastMessagedAt: NOW, lastEmailedAt: null });
    expect(mails()).toEqual([]);
  });

  it("MM-02 paid, waiting and cancelled statements are not marked", async () => {
    const paid = mkBill("Paid", [ana]);
    const waiting = mkBill("Waiting", [ana]);
    const gone = mkBill("Gone", [ana]);
    await record(of(ana, paid));
    await reportOk(ana, of(ana, waiting));
    await cancelBill(gone);
    await messaged([of(ana, paid).id, of(ana, waiting).id, of(ana, gone).id]);
    for (const x of [of(ana, paid), of(ana, waiting), of(ana, gone)]) expect(st(x.id).lastMessagedAt, x.status).toBeNull();
  });

  it("MM-03 a copied message never blocks an email", async () => {
    const b = mkBill("Beach trip", [ana]);
    quiet();
    await messaged([of(ana, b).id]);
    await remindCard(of(ana, b));
    expect(mails()).toHaveLength(1);
  });

  it("MM-04 wrong types and huge arrays are refused without throwing or writing", async () => {
    const b = mkBill("Beach trip", [ana]);
    const x = of(ana, b).id;
    quiet();
    const before = snapshot();
    const bad: unknown[] = [null, undefined, x, 42, {}, { length: 1, 0: x }, [null], [1], [""], [[x]], [{ id: x }], [x, 5], Array(501).fill(x), Array(200_000).fill(x)];
    for (const ids of bad) expect((await messaged(ids)).ok, `${typeof ids} ${String(ids).slice(0, 30)}`).toBe(false);
    expect(snapshot()).toEqual(before);
  });

  it("MM-05 unknown and hostile ids are ignored; only the listed statement changes", async () => {
    const b = mkBill("Beach trip", [ana, ben]);
    quiet();
    await messaged(["nope", "' OR 1=1 --", "%", "*"]);
    expect(snapshot().statements.filter((x) => x.lastMessagedAt)).toEqual([]);
    await messaged([of(ben, b).id, "nope"]);
    expect(snapshot().statements.filter((x) => x.lastMessagedAt).map((x) => x.id)).toEqual([of(ben, b).id]);
  });

  it("MM-06 a member sending ids of other people's statements gets not found and marks nothing", async () => {
    const b = mkBill("Beach trip", [ana, ben]);
    quiet();
    signIn(ana);
    await expect(messaged([of(ben, b).id, of(ana, b).id])).rejects.toThrow(/^NOT_FOUND:/);
    expect(snapshot().statements.filter((x) => x.lastMessagedAt)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("addGuestEmailAction and address changes", () => {
  it("GE-01 an email-less guest is saved and emailed their own link at once", async () => {
    const b = mkBill("Beach trip", [gus, ged]);
    quiet();
    const r = await guestEmail(gus, "gus@example.com", of(gus, b));
    expect(r.message).toBe("Saved, and emailed to gus@example.com.");
    await drain();
    expect(h.sent.map((m) => m.to)).toEqual(["gus@example.com"]);
    expect(tokensIn(h.sent[0].text + h.sent[0].html)).toEqual([shareToken(of(gus, b))]);
  });

  it("GE-02 corrected while the old row is queued: new address at once, old row never goes out", async () => {
    const b = mkBill("Beach trip", [ged]);
    quiet();
    await remindCard(of(ged, b));
    later(1000);
    const r = await guestEmail(ged, "ged.right@example.com", of(ged, b));
    expect(r.message).toBe("Saved, and emailed to ged.right@example.com.");
    await drain();
    expect(h.sent.map((m) => m.to)).toEqual(["ged.right@example.com"]);
    expect(mails().find((m) => m.toEmail === "ged@example.com")!.status).toBe("SKIPPED");
    expect(st(of(ged, b).id).lastEmailedAt).toEqual(new Date());
  });

  it("GE-03 corrected within 24h of a sent reminder: the new address is not made to wait", async () => {
    const b = mkBill("Beach trip", [ged]);
    quiet();
    await remindCard(of(ged, b));
    await drain();
    h.sent = [];
    later(HOUR);
    await guestEmail(ged, "ged.right@example.com", of(ged, b));
    await drain();
    expect(h.sent.map((m) => m.to)).toEqual(["ged.right@example.com"]);
  });

  it("GE-04 queued new-statement, combined and confirmation mail all stay away from the old address", async () => {
    const a = mkBill("Beach trip", [ged]);
    const b = mkBill("Dinner", [ged]);
    db.delete(s.emailLogs).run();
    await remindPersonA(ged); // combined reminder
    const c = mkBill("Paid one", [ged]); // new-statement mail
    await record(of(ged, c)); // confirmation with a link
    mkBill("Fresh", [ged]);
    setUser(ged, { email: "ged.right@example.com" });
    h.sent = [];
    await drain();
    expect(sentTo("ged@example.com")).toEqual([]);
    expect(mails().length).toBeGreaterThanOrEqual(3);
    expect(mails().filter((m) => m.status !== "SKIPPED")).toEqual([]);
    for (const x of [of(ged, a), of(ged, b)]) expect(st(x.id).lastEmailedAt).toBeNull();
  });

  it("GE-05 the same address again while one is queued does not send a second", async () => {
    const b = mkBill("Beach trip", [ged]);
    quiet();
    await remindCard(of(ged, b));
    await guestEmail(ged, "ged@example.com", of(ged, b));
    await drain();
    expect(h.sent).toHaveLength(1);
  });

  it("GE-06 a member, an invalid or a taken address: refused, nothing changes", async () => {
    const b = mkBill("Beach trip", [gus, ana]);
    quiet();
    const before = snapshot();
    expect((await guestEmail(ana, "other@example.com", of(ana, b))).error).toBeTruthy();
    for (const email of ["", "not-an-email", "a@b.com\r\nBcc: x@y.com", "gia@example.com", "ana@example.com", "x".repeat(10_000) + "@example.com"]) {
      expect((await guestEmail(gus, email, of(gus, b))).error, email.slice(0, 30)).toBeTruthy();
    }
    expect(snapshot()).toEqual(before);
  });

  it("GE-07 the paid statement's date stays; open ones are cleared", async () => {
    const paid = mkBill("Paid", [ged]);
    const open = mkBill("Open", [ged]);
    await drain();
    await record(of(ged, paid));
    expect(st(of(ged, paid).id).lastEmailedAt).toEqual(NOW);
    await guestEmail(ged, "ged.right@example.com", of(ged, paid));
    expect(st(of(ged, paid).id).lastEmailedAt).toEqual(NOW);
    expect(st(of(ged, open).id).lastEmailedAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("queue delivery of REMINDER", () => {
  const twoGuests = () => {
    const a = mkBill("Beach trip", [ged, gia]);
    const b = mkBill("Dinner", [ged, gia]);
    quiet();
    return { a, b };
  };

  it("QD-01 each guest gets only their own links, one per line; no link is stored", async () => {
    const { a, b } = twoGuests();
    await remindPersonA(ged);
    await remindPersonA(gia);
    await drain();
    for (const who of [ged, gia]) {
      const [mail] = sentTo(who.email);
      const own = [shareToken(of(who, a)), shareToken(of(who, b))].sort();
      expect(tokensIn(mail.text).sort()).toEqual(own);
      expect(tokensIn(mail.html).sort()).toEqual(own);
      expect(mail.text).not.toContain("/dashboard");
    }
    for (const row of mails()) expect(row.payload + row.subject + row.dedupeKey).not.toMatch(/\/s\/|\.\d+\.[A-Za-z0-9_-]{20,}/);
  });

  it("QD-02 money approved between queue and send drops that line; the rest reads with the live balance", async () => {
    const { a, b } = twoGuests();
    await remindPersonA(ged);
    await record(of(ged, a));
    await record(of(ged, b), { amount: "100", rest: "OWED" });
    db.delete(s.emailLogs).where(eq(s.emailLogs.type, "PAYMENT_APPROVED")).run();
    await drain();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).not.toContain("Beach trip");
    expect(h.sent[0].text).toContain("Dinner");
    expect(h.sent[0].text).toContain("₱200.00");
    expect(tokensIn(h.sent[0].text)).toEqual([shareToken(of(ged, b))]);
    expect(st(of(ged, b).id).lastEmailedAt).toEqual(NOW);
    expect(st(of(ged, a).id).lastEmailedAt, "a dropped line is not marked").toBeNull();
  });

  it("QD-03 all settled or reported before sending: skipped, no date", async () => {
    const { a, b } = twoGuests();
    await remindPersonA(ged);
    await remindPersonA(gia);
    await record(of(ged, a));
    expect(await reportShared(of(ged, b), reportFields(of(ged, b).id))).toEqual({ ok: true });
    await record(of(gia, a));
    await record(of(gia, b));
    db.delete(s.emailLogs).where(eq(s.emailLogs.type, "PAYMENT_APPROVED")).run();
    await drain();
    expect(mails("REMINDER").map((m) => m.status)).toEqual(["SKIPPED", "SKIPPED"]);
    expect(h.sent.filter((m) => m.subject === "Still to pay on Ambagan")).toEqual([]);
    for (const x of [of(ged, a), of(ged, b), of(gia, a), of(gia, b)]) expect(st(x.id).lastEmailedAt).toBeNull();
  });

  it("QD-04 a single-statement reminder whose money was approved before sending is skipped", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-19");
    overdueNow();
    quiet();
    await remindCard(of(ana, b));
    await record(of(ana, b));
    await drain();
    expect(mails("OVERDUE")[0].status).toBe("SKIPPED");
    expect(st(of(ana, b).id).lastEmailedAt).toBeNull();
  });

  it("QD-05 deactivated or erased before sending: skipped, never an error", async () => {
    mkBill("Beach trip", [ana, ben]);
    mkBill("Dinner", [ana, ben]);
    quiet();
    await remindPersonA(ana);
    await remindPersonA(ben);
    setUser(ana, { isActive: false });
    setUser(ben, { isActive: false });
    erasePersonalData(db, { userId: ben.id, actorId: admin.id });
    await drain();
    expect(h.sent).toEqual([]);
    expect(mails("REMINDER").map((m) => m.status)).toEqual(["SKIPPED", "SKIPPED"]);
  });

  it("QD-06 failed then retried: no date until the mail server accepts it; on its way meanwhile", async () => {
    const { a, b } = twoGuests();
    h.failMail = true;
    await remindPersonA(ged);
    await drain();
    expect(mails()[0]).toMatchObject({ status: "PENDING", attempts: 1 });
    for (const x of [of(ged, a), of(ged, b)]) expect(st(x.id).lastEmailedAt).toBeNull();
    expect(said(await remindPersonA(ged))).toBe("An email is already on its way.");
    h.failMail = false;
    later(5 * 60_000);
    await drain();
    for (const x of [of(ged, a), of(ged, b)]) expect(st(x.id).lastEmailedAt).toEqual(new Date());
  });

  it("QD-07 lines say 'due' or 'was due'; titles with markup are escaped in HTML", async () => {
    mkBill("<img src=x onerror=alert(1)>", [ana], "2026-12-19");
    mkBill("Dinner", [ana]);
    overdueNow();
    quiet();
    await remindPersonA(ana);
    await drain();
    expect(h.sent[0].html).not.toContain("<img src=x");
    expect(h.sent[0].text).toContain("was due");
    expect(h.sent[0].text.replace(/was due/g, "")).toMatch(/\bdue\b/);
  });

  it("QD-08 an asking email that is sent counts as Emailed; a confirmation does not", async () => {
    const b = mkBill("Beach trip", [ana, ben]);
    await record(of(ben, b));
    await drain();
    expect(st(of(ana, b).id).lastEmailedAt).toEqual(NOW);
    expect(st(of(ben, b).id).lastEmailedAt).toBeNull();
    expect(mails("PAYMENT_APPROVED")[0].status).toBe("SENT");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("resendEmailAction", () => {
  const sentReminder = async () => {
    const a = mkBill("Beach trip", [ged]);
    const b = mkBill("Dinner", [ged]);
    quiet();
    await remindPersonA(ged);
    await drain();
    h.sent = [];
    return { a, b, id: mails("REMINDER")[0].id };
  };

  it("RS-01 resend ignores the 24-hour wait and builds the link afresh", async () => {
    const { a, b, id } = await sentReminder();
    expect(rotateShareLink(db, { statementId: of(ged, a).id, actorId: admin.id }).ok).toBe(true);
    later(1000);
    expect((await resend(id)).error).toBeUndefined();
    await drain();
    expect(h.sent).toHaveLength(1);
    expect(tokensIn(h.sent[0].text).sort()).toEqual([shareToken(st(of(ged, a).id)), shareToken(of(ged, b))].sort());
  });

  it("RS-02 after a corrected address, resend goes to the new one only", async () => {
    const { a, id } = await sentReminder();
    await guestEmail(ged, "ged.right@example.com", of(ged, a));
    await drain();
    h.sent = [];
    later(1000);
    expect((await resend(id)).error).toBeUndefined();
    await drain();
    expect(h.sent.map((m) => m.to)).toEqual(["ged.right@example.com"]);
  });

  it("RS-03 resend when everything is settled sends no reminder", async () => {
    const { a, b, id } = await sentReminder();
    await record(of(ged, a));
    await record(of(ged, b));
    db.delete(s.emailLogs).where(eq(s.emailLogs.type, "PAYMENT_APPROVED")).run();
    later(1000);
    await resend(id);
    await drain();
    expect(h.sent.filter((m) => m.subject === "Still to pay on Ambagan")).toEqual([]);
  });

  it("RS-04 unknown id, and a row still waiting, are refused with nothing added", async () => {
    mkBill("Beach trip", [ged]);
    const before = snapshot();
    for (const id of ["", "nope", mails()[0].id]) expect((await resend(id)).error, id).toBeTruthy();
    expect(snapshot()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("daily job grouping", () => {
  const job = () => reconcile(db, new Date());
  const reminders = () => mails().filter((m) => ["DUE_TOMORROW", "DUE_TODAY", "OVERDUE", "REMINDER"].includes(m.type));
  /** Every statement id some reminder row asks about. */
  const covered = () => reminders().flatMap((m) => (m.statementId ? [m.statementId] : [...m.payload.matchAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g)].map((x) => x[0])));
  const ids = (...list: Statement[]) => list.map((x) => x.id).sort();

  it("DJ-01 one due statement: exactly as before, no combined email", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-23");
    quiet();
    job();
    expect(reminders().map((m) => [m.type, m.statementId])).toEqual([["DUE_TODAY", of(ana, b).id]]);
  });

  it("DJ-02 two or more due the same morning: one email per person", async () => {
    const a = mkBill("Beach trip", [ana, ged], "2026-12-23");
    const b = mkBill("Dinner", [ana, ged], "2026-12-22");
    const c = mkBill("Lunch", [ana], "2026-12-24");
    quiet();
    job();
    expect(reminders().map((m) => [m.type, m.toEmail]).sort()).toEqual([["REMINDER", "ana@example.com"], ["REMINDER", "ged@example.com"]]);
    expect(covered().sort()).toEqual(ids(of(ana, a), of(ana, b), of(ana, c), of(ged, a), of(ged, b)));
    await drain();
    const combined = h.sent.filter((m) => m.subject === "Still to pay on Ambagan");
    expect(combined).toHaveLength(2);
    expect(tokensIn(combined.find((m) => m.to === "ged@example.com")!.text).sort()).toEqual([shareToken(of(ged, a)), shareToken(of(ged, b))].sort());
    for (const x of [of(ana, a), of(ana, b), of(ana, c)]) expect(st(x.id).lastEmailedAt).toEqual(NOW);
  });

  it("DJ-03 run again the same day, before and after delivery: nothing more", async () => {
    mkBill("Beach trip", [ana], "2026-12-23");
    mkBill("Dinner", [ana], "2026-12-23");
    mkBill("Solo", [ben], "2026-12-23");
    quiet();
    job();
    const after = mails().length;
    job();
    expect(mails()).toHaveLength(after);
    await drain();
    later(HOUR);
    job();
    expect(mails()).toHaveLength(after);
  });

  it("DJ-04 one paid between runs: no repeat", async () => {
    const a = mkBill("Beach trip", [ana], "2026-12-23");
    mkBill("Dinner", [ana], "2026-12-23");
    quiet();
    job();
    await record(of(ana, a));
    job();
    expect(reminders()).toHaveLength(1);
  });

  it("DJ-05 a single went out, then one more falls due: only the new one", async () => {
    const a = mkBill("Beach trip", [ana], "2026-12-23");
    quiet();
    job();
    const b = mkBill("Dinner", [ana], "2026-12-23");
    job();
    job();
    expect(covered().sort()).toEqual(ids(of(ana, a), of(ana, b)));
  });

  it("DJ-06 a combined went out, then one more falls due: only the new one", async () => {
    const a = mkBill("Beach trip", [ana], "2026-12-23");
    const b = mkBill("Dinner", [ana], "2026-12-23");
    quiet();
    job();
    const c = mkBill("Lunch", [ana], "2026-12-23");
    job();
    job();
    expect(covered().sort()).toEqual(ids(of(ana, a), of(ana, b), of(ana, c)));
  });

  it("DJ-07 a combined went out, then two more fall due the same day: both are still reminded, once", async () => {
    const a = mkBill("Beach trip", [ana], "2026-12-23");
    const b = mkBill("Dinner", [ana], "2026-12-23");
    quiet();
    job();
    const c = mkBill("Lunch", [ana], "2026-12-23");
    const d = mkBill("Coffee", [ana], "2026-12-23");
    job();
    job();
    expect(covered().sort()).toEqual(ids(of(ana, a), of(ana, b), of(ana, c), of(ana, d)));
  });

  it("DJ-12 three runs in a day with delivery between, two new each time: all six reminded once", async () => {
    const all: Statement[] = [];
    quiet();
    for (const [first, second] of [["Beach trip", "Dinner"], ["Lunch", "Coffee"], ["Taxi", "Hotel"]]) {
      all.push(of(ana, mkBill(first, [ana], "2026-12-23")), of(ana, mkBill(second, [ana], "2026-12-23")));
      job();
      await drain();
      later(HOUR);
    }
    job();
    expect(covered().sort()).toEqual(ids(...all));
  });

  it("DJ-08 across Manila midnight it is a new day; across 8 am (UTC midnight) it is not", async () => {
    mkBill("Beach trip", [ana], "2026-12-24");
    mkBill("Dinner", [ana], "2026-12-24");
    quiet();
    at("2026-12-23T15:59:00Z"); // 23:59 Manila, due tomorrow
    job();
    expect(reminders()).toHaveLength(1);
    at("2026-12-23T16:01:00Z"); // 00:01 Manila, due today
    job();
    expect(reminders()).toHaveLength(2);
    at("2026-12-23T23:00:00Z"); // 07:00 Manila
    job();
    at("2026-12-24T01:00:00Z"); // 09:00 Manila
    job();
    expect(reminders()).toHaveLength(2);
  });

  it("DJ-09 the daily job ignores the 24-hour wait, and a manual one after it does not", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-23");
    quiet();
    await remindCard(of(ana, b));
    await drain();
    job();
    expect(reminders().map((m) => m.type)).toContain("DUE_TODAY");
    await drain();
    expect(mails("DUE_TODAY")[0].status).toBe("SENT");
    expect(said(await remindCard(of(ana, b)))).toMatch(/24 hours/);
  });

  it("DJ-10 only the reminder days: tomorrow, today, 1, 8, 15, 22 late", async () => {
    mkBill("Beach trip", [ana], "2026-12-20");
    const sentOn: string[] = [];
    for (let day = 18; day <= 31; day++) {
      at(`2026-12-${day}T01:00:00Z`);
      const before = reminders().length;
      job();
      if (reminders().length > before) sentOn.push(`12-${day}`);
    }
    expect(sentOn).toEqual(["12-19", "12-20", "12-21", "12-28"]);
  });

  it("DJ-11 waiting and paid shares, deactivated people and email-less guests are left out; new-statement mail stays separate", async () => {
    const a = mkBill("Beach trip", [ana, ben, gus, dee], "2026-12-23");
    const b = mkBill("Dinner", [ana, ben, gus, dee], "2026-12-23");
    const c = mkBill("Lunch", [ana], "2026-12-23");
    expect(mails("SOA_GENERATED").map((m) => m.statementId)).toContain(of(ana, a).id);
    await reportOk(ana, of(ana, c));
    await record(of(ben, b));
    setUser(dee, { isActive: false });
    db.delete(s.emailLogs).run();
    job();
    expect(reminders().map((m) => m.toEmail).sort()).toEqual(["ana@example.com", "ben@example.com"]);
    expect(covered().sort()).toEqual(ids(of(ana, a), of(ana, b), of(ben, a)));
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("listWhoStillOwes and the Statements page", () => {
  const page = async () => plain(html(await within("statements page", statementsPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) } as never))));
  /** The "Who still owes" section only. */
  const section = (text: string) => {
    const from = text.indexOf("Who still owes");
    if (from < 0) return "";
    const to = text.indexOf("Late fees building up", from);
    return text.slice(from, to < 0 ? undefined : to);
  };

  it("WS-01 only unpaid and overdue; totals, counts, overdue first; deactivated and email-less flagged", async () => {
    const old = mkBill("Old debt", [ana, dee], "2026-12-01", 54900);
    const soon = mkBill("Soon", [ana, gus, ben]);
    const paid = mkBill("Paid", [ana, ged]);
    const waiting = mkBill("Waiting", [gia]);
    const gone = mkBill("Gone", [gia]);
    await record(of(ana, paid));
    await record(of(ged, paid));
    await record(of(ben, soon), { amount: "100", rest: "OWED" });
    await reportOk(gia, of(gia, waiting));
    await cancelBill(gone);
    setUser(dee, { isActive: false });
    overdueNow();
    quiet();
    const list = owes();
    expect(list.map((d) => d.userId).sort()).toEqual([ana.id, ben.id, dee.id, gus.id].sort());
    expect(list.slice(0, 2).map((d) => d.userId).sort(), "those with something overdue come first").toEqual([ana.id, dee.id].sort());
    expect(debtor(ana)).toMatchObject({ totalMinor: 84900, count: 2, overdueCount: 1, lastEmailedAt: null, lastMessagedAt: null, emailOnTheWay: false });
    expect(debtor(ana).statements.map((x) => x.id)).toEqual([of(ana, old).id, of(ana, soon).id]);
    expect(debtor(ben).totalMinor).toBe(20000);
    expect(debtor(dee).isActive).toBe(false);
    expect(debtor(gus)).toMatchObject({ email: null, isGuest: true });
    await messaged([of(ana, soon).id]);
    await remindCard(of(ana, old));
    expect(debtor(ana).emailOnTheWay).toBe(true);
    await drain();
    expect(debtor(ana)).toMatchObject({ lastEmailedAt: NOW, lastMessagedAt: NOW, emailOnTheWay: false });
  });

  it("WS-02 nobody owes: empty, and the section is hidden", async () => {
    const b = mkBill("Beach trip", [ana]);
    await record(of(ana, b));
    expect(owes()).toEqual([]);
    expect(await page()).not.toContain("Who still owes");
  });

  it("WS-03 the section: count, bulk button only with someone overdue, no buttons for a deactivated person", async () => {
    mkBill("Soon", [ana]);
    quiet();
    let text = section(await page());
    expect(text).toContain("Who still owes (1)");
    expect(text).not.toContain("Email everyone overdue");
    expect(text).toContain("Email reminder");
    setUser(ana, { isActive: false });
    text = section(await page());
    expect(text).toContain("Deactivated");
    expect(text).not.toMatch(/Email reminder|Copy message/);
    setUser(ana, { isActive: true });
    mkBill("Old", [ben], "2026-12-01");
    overdueNow();
    expect(section(await page())).toContain("Email everyone overdue (1)");
  });

  it("WS-04 a guest without email has Copy message and no Email reminder", async () => {
    mkBill("Soon", [gus]);
    const text = section(await page());
    expect(text).toContain("Copy message");
    expect(text).not.toContain("Email reminder");
  });

  it("WS-05 the page is admin only", async () => {
    mkBill("Soon", [ana]);
    signIn(null);
    await expect(page()).rejects.toThrow(/^REDIRECT:\/login/);
    signIn(ana);
    await expect(page()).rejects.toThrow(/^NOT_FOUND:/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("messages (shareMessage and the ambag card)", () => {
  const SEE = "See how it was split and how to pay:";

  it("SM-01 unpaid, never edited; then edited", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-30", 50000);
    expect(await cardMessages(b)).toEqual([`Hi Ana! Your ambag for Beach trip is ₱500.00, due Dec 30, 2026. ${SEE} ${linkOf(of(ana, b))}`]);
    db.update(s.bills).set({ revision: 1 }).where(eq(s.bills.id, b)).run();
    expect(await cardMessages(b)).toEqual([`Hi Ana! Beach trip was updated. Your share is now ₱500.00, due Dec 30, 2026. ${SEE} ${linkOf(of(ana, b))}`]);
  });

  it("SM-02 partly paid thanks them for the money received", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-30", 50000);
    await record(of(ana, b), { amount: "300", rest: "OWED" });
    expect(await cardMessages(b)).toEqual([`Hi Ana! We got your ₱300.00 for Beach trip, thank you. ₱200.00 is left, due Dec 30, 2026. ${SEE} ${linkOf(of(ana, b))}`]);
  });

  it("SM-03 overdue, and overdue partly paid: 'was due'", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-19", 50000);
    overdueNow();
    expect(await cardMessages(b)).toEqual([`Hi Ana! A reminder: ₱500.00 for Beach trip was due Dec 19, 2026. ${SEE} ${linkOf(of(ana, b))}`]);
    await record(of(ana, b), { amount: "300", rest: "OWED" });
    expect(await cardMessages(b)).toEqual([`Hi Ana! A reminder: ₱200.00 left of ₱500.00 for Beach trip was due Dec 19, 2026. ${SEE} ${linkOf(of(ana, b))}`]);
  });

  it("SM-04 paid says the money received, more than the share when they differ", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-30", 50000);
    await record(of(ana, b), { amount: "550", reason: "sent extra for parking" });
    expect(await cardMessages(b)).toEqual([`Hi Ana! We got your ₱550.00 for Beach trip. All settled, thank you! ${linkOf(of(ana, b))}`]);
  });

  it("SM-05 paid with part waived says only what was received", async () => {
    const b = mkBill("Beach trip", [ana], "2026-12-30", 50000);
    await record(of(ana, b), { amount: "300", rest: "WAIVE", reason: "birthday treat" });
    expect(await cardMessages(b)).toEqual([`Hi Ana! We got your ₱300.00 for Beach trip. All settled, thank you! ${linkOf(of(ana, b))}`]);
  });

  it("SM-06 waiting, cancelled: no message", async () => {
    const b = mkBill("Beach trip", [ana]);
    await reportOk(ana, of(ana, b));
    expect(await cardMessages(b)).toEqual([]);
    const c = mkBill("Gone", [ben]);
    await cancelBill(c);
    expect(await cardMessages(c)).toEqual([]);
  });

  it("SM-07 each card message has only that person's name, amount and link", async () => {
    const b = mkBill("Beach trip", [ana, ben, ged]);
    await record(of(ben, b), { amount: "123", rest: "OWED" });
    const messages = await cardMessages(b);
    expect(messages).toHaveLength(3);
    for (const who of [ana, ben, ged]) {
      const mine = messages.filter((m) => m.startsWith(`Hi ${who.name!.split(" ")[0]}!`));
      expect(mine).toHaveLength(1);
      expect(tokensIn(mine[0])).toEqual([shareToken(of(who, b))]);
      for (const other of [ana, ben, ged].filter((o) => o !== who)) expect(mine[0]).not.toContain(`${other.name!.split(" ")[0]}!`);
      if (who !== ben) expect(mine[0]).not.toMatch(/123\.00|177\.00/);
    }
  });

  it("SM-08 several owed: total, one line each, overdue first; a member ends with one dashboard link", async () => {
    mkBill("Soon", [ana], "2026-12-30", 100000);
    mkBill("Old", [ana], "2026-12-19", 54900);
    mkBill("Not mine", [ben], "2026-12-19", 77700);
    overdueNow();
    const text = messageFor(ana)!;
    expect(text.startsWith("Hi Ana! You still have ₱1,549.00 to pay on Ambagan:")).toBe(true);
    expect(text.indexOf("Old")).toBeLessThan(text.indexOf("Soon"));
    expect(text.match(/https?:\/\/\S+/g)).toEqual([`${APP}/dashboard`]);
    expect(text.trimEnd().endsWith(`${APP}/dashboard`)).toBe(true);
    expect(text).not.toMatch(/Ben|Not mine|777/);
  });

  it("SM-09 several owed, guest: each line its own link, no dashboard", async () => {
    const a = mkBill("Soon", [ged, gia]);
    const b = mkBill("Other", [ged, gia]);
    const text = messageFor(ged)!;
    expect(tokensIn(text).sort()).toEqual([shareToken(of(ged, a)), shareToken(of(ged, b))].sort());
    expect(text).not.toContain("/dashboard");
    expect(text).not.toContain("Gia");
    expect(text.split("\n").filter((l) => l.includes("/s/"))).toHaveLength(2);
  });

  it("SM-10 one monthly share owed: single wording with plan and month, linking to the statement", async () => {
    const plan = db.insert(s.subscriptions).values({ name: "Spotify", refPrefix: "SPOT", feeMinor: 8000, issueDay: 1, dueDay: 28, kind: "RECURRING" }).returning().get();
    db.insert(s.memberships).values({ userId: ana.id, subscriptionId: plan.id, startPeriod: "2026-12" } as never).run();
    generateStatements(db, { period: "2026-12", now: new Date(), actorId: admin.id, subscriptionId: plan.id });
    const x = db.select().from(s.statements).where(eq(s.statements.userId, ana.id)).get()!;
    const text = messageFor(ana)!;
    expect(text).toMatch(/your Spotify December 2026 share/i);
    expect(text).toContain("₱80.00");
    expect(text).toContain(`${APP}/statements/${x.id}`);
    expect(text).not.toContain("/s/");
    expect((await remindPersonA(ana)).error, "monthly statements can be reminded by hand").toBeUndefined();
  });

  it("SM-11 control characters in a guest's name never reach mail headers or messages", async () => {
    const added = await act("addGuestInlineAction", bill.addGuestInlineAction as never, { name: "Mal\r\nBcc: x@y.com\u0000\u0007 Lory\u202E", email: "mal@example.com" });
    const guest = (added as unknown as { guest?: { id: string } }).guest;
    if (!guest) return; // refusing the name is also safe
    const mal = db.select().from(s.users).where(eq(s.users.id, guest.id)).get()!;
    mkBill("Beach trip", [mal]);
    mkBill("Din\r\nner", [mal]);
    quiet();
    await remindPersonA(mal);
    await drain();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].to).toBe("mal@example.com");
    expect(h.sent[0].subject).not.toMatch(/[\r\n]/);
    const unsafe = [...messageFor(mal)!].filter((c) => (c < " " && c !== "\n") || c === "\u202E");
    expect(unsafe).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("payment acknowledgment, member and private link", () => {
  const made = () => {
    const b = mkBill("Beach trip", [ana, ben, ged], DUE, 50000);
    return { x: of(ana, b), y: of(ben, b), g: of(ged, b) };
  };
  const bothNull = (x: Statement, paymentId: string) => {
    expect(getAcknowledgment(db, x.userId, paymentId), "member").toBeNull();
    expect(getSharedAcknowledgment(db, x.id, paymentId), "link").toBeNull();
  };
  const bothPages = async (owner: User, x: Statement, paymentId: string) => {
    signIn(owner);
    await expect(memberAck(paymentId), "member page").rejects.toThrow(/^NOT_FOUND:/);
    signIn(null);
    await expect(sharedAck(shareToken(st(x.id)), paymentId), "link page").rejects.toThrow(/^NOT_FOUND:/);
    signIn(admin);
  };
  const shareText = (statementId: string, paymentId: string) =>
    strings(PaymentAcknowledgment({ acknowledgment: getSharedAcknowledgment(db, statementId, paymentId)!, now: new Date(), privateLink: true })).find((t) =>
      t.startsWith("Ambagan payment acknowledgment\n"),
    );

  it("AK-01 all seven items, the title and the not-a-receipt line, member and link", async () => {
    const { x } = made();
    const id = await reportOk(ana, x, { amountPesos: "300", transactionRef: "5000000007919", transactionDate: "2026-12-20T09:00" });
    await approve(id, { rest: "OWED" });
    signIn(ana);
    const member = plain(html(await memberAck(id)));
    signIn(null);
    const shared = plain(html(await sharedAck(shareToken(st(x.id)), id)));
    for (const text of [member, shared]) {
      for (const part of ["Ambagan", "Payment acknowledgment", "Ana Reyes", "Beach trip", x.reference, "₱300.00", "Dec 20, 2026", "GCash", "5000000007919", "Confirmed", "Remaining balance, as of Dec 23, 2026", "₱200.00", DISCLAIMER, "Print"]) {
        expect(text, part).toContain(part);
      }
      expect(text).not.toContain("Ben Cruz");
    }
  });

  it("AK-02 the shared text carries the seven items and the disclaimer, and no link", async () => {
    const { g } = made();
    const id = await record(g, { amount: "500" });
    signIn(null);
    const text = shareText(g.id, id)!;
    for (const part of ["Ged", "Beach trip", g.reference, "₱500.00", "Not specified", "Confirmed", "Remaining balance", "₱0.00", DISCLAIMER]) expect(text, part).toContain(part);
    expect(text).not.toMatch(/https?:|\/s\/|\/payments\/|\/dashboard/);
    expect(text).not.toContain(shareToken(st(g.id)));
  });

  it("AK-03 admin-recorded without date, method or reference: 'Not specified', no Reference row", async () => {
    const { x } = made();
    const id = await record(x, { amount: "500" });
    expect(getAcknowledgment(db, ana.id, id)).toMatchObject({ paidOn: null, method: null, transactionRef: null, amountMinor: 50000, remainingMinor: 0, status: "APPROVED" });
    signIn(ana);
    const text = plain(html(await memberAck(id)));
    expect(text.match(/Not specified/g)).toHaveLength(2);
    expect(text).not.toMatch(/\bReference\b/);
    expect(text).not.toMatch(/Waived|more than was due/);
  });

  it("AK-04 the amount is what was approved, not what was reported; overpaid and waived lines", async () => {
    const { x, y } = made();
    const id = await reportOk(ana, x, { amountPesos: "500" });
    await approve(id, { amount: "550", adjustmentNote: "secret admin note" });
    expect(getAcknowledgment(db, ana.id, id)).toMatchObject({ amountMinor: 55000, overpaidMinor: 5000, remainingMinor: 0 });
    signIn(ana);
    expect(plain(html(await memberAck(id)))).toContain("Paid ₱50.00 more than was due");
    signIn(admin);
    const part = await record(y, { amount: "300", rest: "WAIVE", reason: "secret admin note", payerName: "Secret Payer", notes: "secret admin note" });
    signIn(ben);
    const text = plain(html(await memberAck(part)));
    expect(text).toContain("Waived ₱200.00");
    expect(text).not.toMatch(/secret/i);
  });

  it("AK-05 payer name and the admin's note never appear", async () => {
    const { x } = made();
    const id = await record(x, { amount: "100", rest: "OWED", payerName: "Secret Payer", notes: "secret admin note" });
    for (const data of [getAcknowledgment(db, ana.id, id), getSharedAcknowledgment(db, x.id, id)]) expect(JSON.stringify(data)).not.toMatch(/secret/i);
    expect(shareText(x.id, id)).not.toMatch(/secret/i);
    signIn(ana);
    expect(html(await memberAck(id))).not.toMatch(/secret/i);
    signIn(null);
    expect(html(await sharedAck(shareToken(st(x.id)), id))).not.toMatch(/secret/i);
  });

  it("AK-06 pending and declined are not found", async () => {
    const { x } = made();
    const id = await reportOk(ana, x);
    bothNull(x, id);
    await bothPages(ana, x, id);
    await decline(id);
    bothNull(x, id);
    await bothPages(ana, x, id);
  });

  it("AK-07 a waiver-only row is not found", async () => {
    const { x } = made();
    await record(x, { amount: "100", rest: "OWED" });
    await waive(x);
    const waiver = rows(x.id).find((p) => p.amountMinor === 0)!;
    bothNull(x, waiver.id);
    await bothPages(ana, x, waiver.id);
  });

  it("AK-08 reversed opens, says Reversed, has no Share", async () => {
    const { x } = made();
    const id = await record(x, { amount: "500" });
    await reverse(id);
    signIn(ana);
    const text = plain(html(await memberAck(id)));
    expect(text).toContain("Reversed");
    expect(text).toContain("₱500.00");
    expect(text).not.toContain("Confirmed");
    expect(shareText(x.id, id), "no text is handed to a Share button").toBeUndefined();
    signIn(null);
    expect(plain(html(await sharedAck(shareToken(st(x.id)), id)))).toContain("Reversed");
  });

  it("AK-09 someone else's payment, another statement of one's own, hostile ids: not found; signed out goes to sign-in", async () => {
    const { x, y } = made();
    const mine = await record(x, { amount: "500" });
    const other = mkBill("Dinner", [ana]);
    signIn(ben);
    await expect(memberAck(mine)).rejects.toThrow(/^NOT_FOUND:/);
    signIn(admin);
    await expect(memberAck(mine), "ownership is in the query").rejects.toThrow(/^NOT_FOUND:/);
    signIn(null);
    await expect(memberAck(mine)).rejects.toThrow(/^REDIRECT:\/login/);
    await expect(sharedAck(shareToken(y), mine), "another person's link").rejects.toThrow(/^NOT_FOUND:/);
    await expect(sharedAck(shareToken(of(ana, other)), mine), "own other statement's link").rejects.toThrow(/^NOT_FOUND:/);
    expect(getAcknowledgment(db, ben.id, mine)).toBeNull();
    expect(getSharedAcknowledgment(db, y.id, mine)).toBeNull();
    for (const bad of ["", "nope", "../../x", "' OR 1=1 --", "x".repeat(100_000)]) {
      expect(getAcknowledgment(db, ana.id, bad)).toBeNull();
      expect(getSharedAcknowledgment(db, x.id, bad)).toBeNull();
    }
  });

  it("AK-10 a forged, replaced or deactivated person's link is not found", async () => {
    const { x } = made();
    const id = await record(x, { amount: "500" });
    const token = shareToken(x);
    signIn(null);
    await expect(sharedAck(`${x.id}.${x.linkVersion}.${"A".repeat(token.split(".")[2].length)}`, id)).rejects.toThrow(/^NOT_FOUND:/);
    await expect(sharedAck("junk", id)).rejects.toThrow(/^NOT_FOUND:/);
    rotateShareLink(db, { statementId: x.id, actorId: admin.id });
    await expect(sharedAck(token, id)).rejects.toThrow(/^NOT_FOUND:/);
    await sharedAck(shareToken(st(x.id)), id);
    setUser(ana, { isActive: false });
    await expect(sharedAck(shareToken(st(x.id)), id)).rejects.toThrow(/^NOT_FOUND:/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("private link validity", () => {
  const due = "2027-01-10";
  /** End of the due day in Manila. */
  const DUE_END = new Date("2027-01-10T15:59:59Z").getTime();
  const valid = (token: string) => verifyShareToken(db, token, new Date()).ok;
  const make = () => {
    const x = of(ged, mkBill("Beach trip", [ged], due));
    return { x, token: shareToken(x) };
  };
  const after = (from: number, days: number) => vi.setSystemTime(new Date(from + days * DAY));

  it("LK-01 while owed or waiting it works however long past due", async () => {
    const { x, token } = make();
    at("2027-08-01T04:00:00Z");
    expect(valid(token), "unpaid, not yet marked overdue").toBe(true);
    overdueNow();
    expect(valid(token), "overdue").toBe(true);
    expect(await reportShared(x, reportFields(x.id, { transactionDate: "2027-08-01T10:00" }))).toEqual({ ok: true });
    expect(st(x.id).status).toBe("UNDER_VERIFICATION");
    at("2028-03-01T04:00:00Z");
    expect(valid(token), "under verification").toBe(true);
  });

  it("LK-02 paid before the due date: 90 days after the due date", async () => {
    const { x, token } = make();
    await record(x);
    after(DUE_END, 89);
    expect(valid(token)).toBe(true);
    after(DUE_END, 91);
    expect(valid(token)).toBe(false);
  });

  it("LK-03 paid 200 days late: 90 days after settlement", async () => {
    const { x, token } = make();
    at("2027-07-29T04:00:00Z");
    overdueNow();
    await record(x);
    const settled = Date.now();
    after(settled, 89);
    expect(valid(token)).toBe(true);
    after(settled, 91);
    expect(valid(token)).toBe(false);
  });

  it("LK-04 waived long after due: 90 days from the waiver", async () => {
    const { x, token } = make();
    await record(x, { amount: "100", rest: "OWED" });
    at("2027-07-29T04:00:00Z");
    overdueNow();
    await waive(x);
    const settled = Date.now();
    after(settled, 89);
    expect(valid(token)).toBe(true);
    after(settled, 91);
    expect(valid(token)).toBe(false);
  });

  it("LK-05 cancelled: 90 days after the later of the due date and the cancellation", async () => {
    const early = make();
    await cancelBill(early.x.billId!);
    const late = make();
    at("2027-07-29T04:00:00Z");
    await cancelBill(late.x.billId!);
    const cancelled = Date.now();
    after(DUE_END, 89);
    expect(valid(early.token)).toBe(true);
    after(DUE_END, 91);
    expect(valid(early.token)).toBe(false);
    after(cancelled, 89);
    expect(valid(late.token)).toBe(true);
    after(cancelled, 91);
    expect(valid(late.token)).toBe(false);
  });

  it("LK-06 replaced: dead at once even while owed", async () => {
    const { x, token } = make();
    rotateShareLink(db, { statementId: x.id, actorId: admin.id });
    expect(valid(token)).toBe(false);
    expect(valid(shareToken(st(x.id)))).toBe(true);
  });

  it("LK-07 a payment undone long after reopens the link", async () => {
    const { x, token } = make();
    const id = await record(x);
    at("2027-09-01T04:00:00Z");
    expect(valid(token)).toBe(false);
    await reverse(id);
    expect(valid(token)).toBe(true);
  });

  it("LK-08 a reminder for an old debt carries a link that works, and it can be reported through", async () => {
    const { x } = make();
    at("2027-08-01T04:00:00Z");
    overdueNow();
    quiet();
    await remindCard(x);
    await drain();
    const [token] = tokensIn(h.sent[0].text);
    expect(valid(token)).toBe(true);
    expect(await reportShared(x, reportFields(x.id, { transactionDate: "2027-08-01T10:00" }))).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("submission id replay (submitPaymentAction, submitSharedPaymentAction)", () => {
  const FIRST = "Your first report already arrived. Check History.";
  const setup = () => {
    const b = mkBill("Beach trip", [ana, ben, ged, gia]);
    const c = mkBill("Dinner", [ana, ged]);
    return { x: of(ana, b), y: of(ben, b), g: of(ged, b), x2: of(ana, c), g2: of(ged, c) };
  };
  const fields = (x: Statement, id: string, over: Record<string, string> = {}) =>
    reportFields(x.id, { submissionId: id, transactionRef: "REF-REPLAY-001", amountPesos: "300", ...over });

  it("SB-01 the id is the payment's id; the same report again is success and writes nothing", async () => {
    const { x } = setup();
    const id = uid();
    expect(await report(ana, fields(x, id))).toEqual({ ok: true });
    expect(rows(x.id).map((p) => p.id)).toEqual([id]);
    const before = snapshot();
    expect(await report(ana, fields(x, id))).toEqual({ ok: true });
    expect(snapshot()).toEqual(before);
  });

  it("SB-02 any changed detail: refused, pointing at History, nothing written", async () => {
    const { x } = setup();
    const id = uid();
    await report(ana, fields(x, id));
    const before = snapshot();
    for (const over of [{ amountPesos: "250" }, { transactionRef: "REF-REPLAY-002" }, { destinationMethodId: maya.id }, { transactionDate: "2026-12-23T09:00" }, { sendingAppChoice: "GCash" }, { notes: "Sent by my sister" }] as Record<string, string>[]) {
      const r = await report(ana, fields(x, id, over));
      expect(r.state?.error, JSON.stringify(over)).toBe(FIRST);
    }
    expect(snapshot()).toEqual(before);
  });

  it("SB-03 through the private link: same is success; changed says reload", async () => {
    const { g } = setup();
    const id = uid();
    expect(await reportShared(g, fields(g, id))).toEqual({ ok: true });
    const before = snapshot();
    expect(await reportShared(g, fields(g, id))).toEqual({ ok: true });
    const r = await reportShared(g, fields(g, id, { amountPesos: "250" }));
    expect(r.state?.error).toMatch(/Reload this page/i);
    expect(snapshot()).toEqual(before);
  });

  it("SB-04 declined since: the same report is refused, so the decline isn't hidden", async () => {
    const { x } = setup();
    const id = uid();
    await report(ana, fields(x, id));
    await decline(id);
    const before = snapshot();
    expect((await report(ana, fields(x, id))).state?.error).toBe(FIRST);
    expect((await report(ana, fields(x, id, { amountPesos: "250" }))).state?.error).toBe(FIRST);
    expect(snapshot()).toEqual(before);
  });

  it("SB-05 reversed since: the same", async () => {
    const { x } = setup();
    const id = uid();
    await report(ana, fields(x, id));
    await approve(id);
    await reverse(id);
    const before = snapshot();
    expect((await report(ana, fields(x, id))).state?.error).toBe(FIRST);
    expect(snapshot()).toEqual(before);
  });

  it("SB-06 the admin corrected the amount: the original report replays as success, the corrected figure does not", async () => {
    const { x } = setup();
    const id = uid();
    await report(ana, fields(x, id));
    await approve(id, { amount: "250", rest: "OWED" });
    const before = snapshot();
    expect(await report(ana, fields(x, id))).toEqual({ ok: true });
    expect((await report(ana, fields(x, id, { amountPesos: "250" }))).state?.error).toBe(FIRST);
    expect(snapshot()).toEqual(before);
  });

  it("SB-07 another user, another statement, or an admin-recorded payment's id: refused, nothing written, nothing told", async () => {
    const { x, y, x2, g, g2 } = setup();
    const id = uid();
    await report(ana, fields(x, id));
    const recorded = await record(x2, { amount: "100", rest: "OWED" });
    const before = snapshot();
    for (const [name, u, f] of [
      ["other user, their own statement", ben, fields(y, id)],
      ["other user, same statement", ben, fields(x, id)],
      ["same user, other statement", ana, fields(x2, id)],
      ["admin-recorded id", ana, fields(x2, recorded)],
    ] as const) {
      const r = await report(u, f);
      expect(r.ok, name).toBe(false);
      expect(r.state?.error, name).toBeTruthy();
      expect(r.state!.error, name).not.toContain("first report");
    }
    expect((await reportShared(g, fields(g, id))).ok, "another person's link").toBe(false);
    expect((await reportShared(g2, fields(g2, id))).ok, "another link").toBe(false);
    expect(snapshot()).toEqual(before);
  });

  it("SB-08 a malformed id is refused and writes nothing", async () => {
    const { x, g } = setup();
    const before = snapshot();
    for (const id of ["", " ", "abc", "123", "x".repeat(5000), "' OR 1=1 --", "00000000-0000-0000-0000-00000000000g"]) {
      expect((await report(ana, fields(x, id))).ok, id.slice(0, 40)).toBe(false);
      expect((await reportShared(g, fields(g, id))).ok, id.slice(0, 40)).toBe(false);
    }
    expect(snapshot()).toEqual(before);
  });

  it("SB-09 no id still reports, once", async () => {
    const { x } = setup();
    const bare = fields(x, "unused");
    delete bare.submissionId;
    expect(await report(ana, bare)).toEqual({ ok: true });
    const before = snapshot();
    expect((await report(ana, bare)).ok).toBe(false);
    expect(snapshot()).toEqual(before);
  });

  it("SB-10 sent twice at once: one payment, both success", async () => {
    const { x } = setup();
    const id = uid();
    signIn(ana);
    const f = fields(x, id);
    const results = await within(
      "SB-10",
      Promise.allSettled([memberActions.submitPaymentAction({} as never, form(f)), memberActions.submitPaymentAction({} as never, form(f))]),
    );
    for (const r of results) {
      expect(r.status).toBe("rejected");
      expect(String((r as PromiseRejectedResult).reason)).toContain("REDIRECT:/payments?sent=1");
    }
    expect(rows(x.id)).toHaveLength(1);
  });

  it("SB-11 a refused report writes no payment, so the same id works once fixed", async () => {
    const { x } = setup();
    const id = uid();
    expect((await report(ana, fields(x, id, { transactionRef: "" }))).ok).toBe(false);
    expect(rows()).toEqual([]);
    expect(await report(ana, fields(x, id))).toEqual({ ok: true });
  });

  it("SB-12 the replay is answered first: destination switched off and ambag edited since", async () => {
    const { x } = setup();
    const id = uid();
    await report(ana, fields(x, id));
    db.update(s.paymentMethods).set({ isActive: false }).where(eq(s.paymentMethods.id, gcash.id)).run();
    db.update(s.bills).set({ revision: 3 }).where(eq(s.bills.id, x.billId!)).run();
    const before = snapshot();
    expect(await report(ana, fields(x, id))).toEqual({ ok: true });
    expect(snapshot()).toEqual(before);
  });

  it("SB-13 signed out: to sign-in, nothing written, even with a real id", async () => {
    const { x } = setup();
    const id = uid();
    await report(ana, fields(x, id));
    const before = snapshot();
    signIn(null);
    await expect(act("SB-13", memberActions.submitPaymentAction as never, fields(x, id))).rejects.toThrow(/^REDIRECT:\/login/);
    expect(snapshot()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("past the due day, before the daily job has marked it overdue", () => {
  const setup = () => {
    const b = mkBill("Beach trip", [ana, ben], "2026-12-22");
    quiet();
    expect(st(of(ana, b).id).status).toBe("UNPAID");
    return b;
  };
  const delivered = async () => {
    await drain();
    return mails().map((m) => `${m.type}:${m.status}`);
  };

  it("OD-01 Email reminder on the card really goes out", async () => {
    const b = setup();
    await remindCard(of(ana, b));
    expect((await delivered()).join()).toMatch(/:SENT$/);
    expect(h.sent).toHaveLength(1);
    expect(st(of(ana, b).id).lastEmailedAt).toEqual(NOW);
  });

  it("OD-02 the person reminder for their one debt really goes out", async () => {
    setup();
    await remindPersonA(ana);
    await delivered();
    expect(h.sent).toHaveLength(1);
  });

  it("OD-03 the bulk overdue button emails as many people as it counts", async () => {
    setup();
    const page = plain(html(await within("statements page", statementsPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) } as never))));
    const counted = Number(page.match(/Email everyone overdue \((\d+)\)/)?.[1] ?? 0);
    await remindOverdueA();
    await delivered();
    expect(h.sent).toHaveLength(counted);
  });

  it("OD-04 a combined reminder says 'was due' for the past one", async () => {
    setup();
    mkBill("Dinner", [ana]);
    quiet();
    await remindPersonA(ana);
    await delivered();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].text).toContain("was due");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("ambag page states", () => {
  const view = async (billId: string) => plain(html(await ambag(billId)));

  it("CA-01 bulk button with the count when two or more owe; none for one", async () => {
    const b = mkBill("Beach trip", [ana, ben, ged]);
    expect(await view(b)).toContain("Email everyone who still owes (3)");
    await record(of(ana, b));
    await record(of(ben, b));
    expect(await view(b)).not.toContain("Email everyone who still owes");
  });

  it("CA-02 'Email on its way' while queued, then 'Emailed' and 'Message copied' dates", async () => {
    const b = mkBill("Beach trip", [ana]);
    quiet();
    await remindCard(of(ana, b));
    expect(await view(b)).toContain("Email on its way");
    await drain();
    await messaged([of(ana, b).id]);
    const text = await view(b);
    expect(text).not.toContain("Email on its way");
    expect(text).toContain("Emailed Dec 23");
    expect(text).toContain("Message copied Dec 23");
    expect(text).not.toMatch(/Reminded/);
  });

  it("CA-03 a guest without email is offered 'Add their email', copy and share text, and no Email reminder", async () => {
    const b = mkBill("Beach trip", [gus]);
    const text = await view(b);
    expect(text).toMatch(/Add their email/i);
    expect(text).not.toContain("Email reminder");
    expect(await cardMessages(b)).toHaveLength(1);
  });

  it("CA-04 the page is admin only", async () => {
    const b = mkBill("Beach trip", [ana]);
    signIn(null);
    await expect(view(b)).rejects.toThrow(/^REDIRECT:\/login/);
    signIn(ana);
    await expect(view(b)).rejects.toThrow(/^NOT_FOUND:/);
  });
});
