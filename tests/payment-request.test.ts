import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shareMessage } from "@/lib/share-message";
import { createBill } from "@/server/bills";
import { getBillDetail } from "@/server/bills/queries";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { resendEmail } from "@/server/email/queue";
import { runEmailQueue } from "@/server/email/worker";
import { addGuest, setGuestEmail } from "@/server/members/guests";
import { markMessaged } from "@/server/reminders/messaged";
import { listWhoStillOwes } from "@/server/reminders/owes";
import { remindBill, remindedMany, remindedOne, remindOverdue, remindPerson, remindStatement, type RemindResult } from "@/server/reminders/remind";
import { createTestDbWithMethod } from "./helpers/db";

const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string; text: string }[], fail: false }));
const current = vi.hoisted(() => ({ db: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ getEnv: () => ({ APP_URL: "https://app.test" }) }));
vi.mock("@/server/db/client", async (original) => ({ ...(await original<typeof import("@/server/db/client")>()), getDb: () => current.db }));
vi.mock("@/server/email/transport", () => ({
  sendMail: async (message: (typeof mail.sent)[number]) => {
    if (mail.fail) throw new Error("smtp down");
    mail.sent.push(message);
  },
}));

let db: Db;
let admin: typeof s.users.$inferSelect;
let ana: typeof s.users.$inferSelect;
let tito: typeof s.users.$inferSelect;

const NOW = new Date();
const HOUR = 60 * 60 * 1000;
const at = (ms: number) => new Date(NOW.getTime() + ms);
const inDays = (days: number) => new Date(NOW.getTime() + days * 24 * HOUR).toISOString().slice(0, 10);

function ambag(title: string, participants: string[], dueInDays = 15) {
  const bill = createBill(db, {
    billId: crypto.randomUUID(),
    title,
    dueDate: inDays(dueInDays),
    split: { v: 1, method: "EQUAL", totalMinor: participants.length * 20000, participants },
    actorId: admin.id,
    now: NOW,
  });
  if (!bill.ok) throw new Error("bill");
  // Creating it queues "your ambag is ready"; these tests start from a quiet queue.
  db.delete(s.emailLogs).run();
  const of = (userId: string) => bill.statements.find((st) => st.userId === userId)!;
  return { id: bill.bill.id, of };
}

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "x".repeat(32));
  mail.sent.length = 0;
  mail.fail = false;
  db = createTestDbWithMethod();
  current.db = db;
  admin = db.insert(s.users).values({ email: "admin@example.com", name: "Admin", role: "ADMIN" }).returning().get();
  ana = db.insert(s.users).values({ email: "ana@example.com", name: "Ana" }).returning().get();
  const guest = addGuest(db, { name: "Tito Boy", actorId: admin.id });
  if (!guest.ok) throw new Error(guest.error);
  tito = guest.user;
});

const logs = () => db.select().from(s.emailLogs).all();
const statement = (id: string) => db.select().from(s.statements).where(eq(s.statements.id, id)).get()!;
const update = (id: string, values: Partial<typeof s.statements.$inferInsert>) => db.update(s.statements).set(values).where(eq(s.statements.id, id)).run();
const outcomes = (result: RemindResult) => (result.ok ? result.people.map((p) => p.outcome) : [result.error]);
const remind = (statementId: string, now = NOW) => remindStatement(db, { statementId, actorId: admin.id, now });
const audits = () => db.select().from(s.auditLogs).where(eq(s.auditLogs.action, "statement.reminded")).all();
const giveTitoEmail = (email = "tito@example.com") => setGuestEmail(db, { userId: tito.id, email, actorId: admin.id });

describe("reminding by hand", () => {
  it("first sends 'your ambag is ready', then a reminder, and an overdue one when it is late", async () => {
    const share = ambag("Karaoke", [admin.id, ana.id]).of(ana.id);
    expect(outcomes(remind(share.id, at(-3000)))).toEqual(["SENT"]);
    expect(logs().map((e) => e.type)).toEqual(["SOA_GENERATED"]);
    await runEmailQueue();
    expect(statement(share.id).lastEmailedAt).not.toBeNull();

    update(share.id, { lastEmailedAt: at(-25 * HOUR) });
    remind(share.id, at(-2000));
    expect(logs().at(-1)).toMatchObject({ type: "REMINDER", subject: "Still to pay on Ambagan" });
    await runEmailQueue();
    expect(mail.sent.at(-1)!.text).toContain("is due");

    update(share.id, { lastEmailedAt: at(-25 * HOUR), dueAt: at(-48 * HOUR) });
    remind(share.id, at(-1000));
    expect(logs().at(-1)!.type).toBe("OVERDUE");
    expect(audits()).toHaveLength(3);
  });

  it("waits 24 hours after the last email reached the mail server", () => {
    const share = ambag("Karaoke", [admin.id, ana.id]).of(ana.id);
    update(share.id, { lastEmailedAt: NOW });

    const early = remind(share.id, at(24 * HOUR - 60_000));
    expect(early).toMatchObject({ ok: true, people: [{ outcome: "TOO_SOON", retryAt: at(24 * HOUR) }] });
    expect(logs()).toHaveLength(0);
    expect(audits()).toHaveLength(0);
    if (early.ok) expect(remindedOne(early.people[0]).error).toMatch(/^Emailed in the last 24 hours\. You can send again after \w{3} \d+, /);

    expect(outcomes(remind(share.id, at(24 * HOUR + 60_000)))).toEqual(["SENT"]);
  });

  it("sends one email when pressed twice at once", () => {
    const share = ambag("Karaoke", [admin.id, ana.id]).of(ana.id);
    expect(outcomes(remind(share.id))).toEqual(["SENT"]);
    expect(outcomes(remind(share.id))).toEqual(["ON_ITS_WAY"]);
    expect(logs()).toHaveLength(1);
    expect(getBillDetail(db, share.billId!)!.rows[0].emailOnTheWay).toBe(true);
    expect(listWhoStillOwes(db, { appUrl: "https://app.test" })[0].emailOnTheWay).toBe(true);
  });

  it("leaves last emailed unset when a send fails or is skipped", async () => {
    const share = ambag("Karaoke", [admin.id, ana.id]).of(ana.id);
    mail.fail = true;
    remind(share.id);
    await runEmailQueue();
    expect(logs()[0].status).toBe("PENDING");
    expect(statement(share.id).lastEmailedAt).toBeNull();

    mail.fail = false;
    db.update(s.emailLogs).set({ nextAttemptAt: at(-HOUR) }).run();
    update(share.id, { status: "PAID", outstandingMinor: 0 });
    await runEmailQueue();
    expect(logs()[0].status).toBe("SKIPPED");
    expect(statement(share.id).lastEmailedAt).toBeNull();
  });

  it("is admin only, and says why nothing was sent", () => {
    const bill = ambag("Karaoke", [admin.id, ana.id, tito.id]);
    expect(remindStatement(db, { statementId: bill.of(ana.id).id, actorId: ana.id })).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(remind(crypto.randomUUID())).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(outcomes(remind(bill.of(tito.id).id))).toEqual(["NO_EMAIL"]);
    update(bill.of(ana.id).id, { status: "PAID", outstandingMinor: 0 });
    expect(outcomes(remind(bill.of(ana.id).id))).toEqual(["NOT_OWED"]);
    db.update(s.users).set({ isActive: false }).where(eq(s.users.id, tito.id)).run();
    expect(outcomes(remind(bill.of(tito.id).id))).toEqual(["INACTIVE"]);
    expect(logs()).toHaveLength(0);
  });

  it("counts a bulk send by what happened", () => {
    const bill = ambag("Karaoke", [admin.id, ana.id, tito.id]);
    const result = remindBill(db, { billId: bill.id, actorId: admin.id });
    expect(result.ok && remindedMany(result.people)).toBe("Emailed 1. Skipped 1: 1 has no email.");
    const again = remindBill(db, { billId: bill.id, actorId: admin.id });
    expect(again.ok && remindedMany(again.people)).toBe("Emailed 0. Skipped 2: 1 has an email on its way, 1 has no email.");
  });
});

describe("one email for everything a person owes", () => {
  const two = () => {
    giveTitoEmail();
    return [ambag("Karaoke", [admin.id, ana.id, tito.id]).of(tito.id), ambag("Beach trip", [admin.id, ana.id, tito.id]).of(tito.id)];
  };

  it("drops a line settled while queued, gives a guest each line's own link and stores none", async () => {
    const [karaoke, beach] = two();
    const third = ambag("Dinner", [admin.id, tito.id]).of(tito.id);
    expect(outcomes(remindPerson(db, { userId: tito.id, actorId: admin.id }))).toEqual(["SENT"]);
    expect(logs()).toHaveLength(1);
    expect(logs()[0].payload).not.toContain("/s/");
    update(third.id, { status: "PAID", outstandingMinor: 0 });
    await runEmailQueue();

    const [{ text, html }] = mail.sent;
    for (const body of [text, html]) {
      expect(body).toContain("Karaoke");
      expect(body).toContain("Beach trip");
      expect(body).not.toContain("Dinner");
      expect(new Set(body.match(/https:\/\/app\.test\/s\/[\w.-]+/g)).size).toBe(2);
      expect(body).toContain("₱400.00");
    }
    expect(statement(karaoke.id).lastEmailedAt).not.toBeNull();
    expect(statement(beach.id).lastEmailedAt).not.toBeNull();
    expect(statement(third.id).lastEmailedAt).toBeNull();
  });

  it("reads like a single reminder when one line is left, and is skipped when none are", async () => {
    const [karaoke, beach] = two();
    remindPerson(db, { userId: tito.id, actorId: admin.id });
    update(beach.id, { status: "CANCELLED", outstandingMinor: 0 });
    await runEmailQueue();
    expect(mail.sent[0].text).toContain("Your ambag for Karaoke (₱200.00) is due");
    expect(mail.sent[0].text).toContain("Pay now: https://app.test/s/");

    update(karaoke.id, { lastEmailedAt: null });
    remindPerson(db, { userId: tito.id, actorId: admin.id, now: at(48 * HOUR) });
    update(karaoke.id, { status: "PAID", outstandingMinor: 0 });
    db.update(s.emailLogs).set({ nextAttemptAt: at(-HOUR) }).where(eq(s.emailLogs.status, "PENDING")).run();
    await runEmailQueue();
    expect(logs().at(-1)!.status).toBe("SKIPPED");
    expect(mail.sent).toHaveLength(1);
  });

  it("points a member at their dashboard", async () => {
    ambag("Karaoke", [admin.id, ana.id]);
    ambag("Beach trip", [admin.id, ana.id]);
    remindPerson(db, { userId: ana.id, actorId: admin.id });
    await runEmailQueue();
    expect(mail.sent[0].text).toContain("https://app.test/dashboard");
    expect(mail.sent[0].text).not.toContain("/s/");
  });

  it("lists everything when only some of it is waiting, and nothing when all of it is", () => {
    const [karaoke, beach] = two();
    update(karaoke.id, { lastEmailedAt: NOW });
    expect(outcomes(remindPerson(db, { userId: tito.id, actorId: admin.id, now: NOW }))).toEqual(["SENT"]);
    expect(JSON.parse(logs()[0].payload).statementIds.split(",").sort()).toEqual([karaoke.id, beach.id].sort());
    expect(outcomes(remindPerson(db, { userId: tito.id, actorId: admin.id, now: NOW }))).toEqual(["ON_ITS_WAY"]);
  });

  it("emails everyone with something overdue, and nobody else", () => {
    const bill = ambag("Karaoke", [admin.id, ana.id]);
    ambag("Beach trip", [admin.id, tito.id]);
    update(bill.of(ana.id).id, { dueAt: at(-48 * HOUR) });
    expect(remindOverdue(db, { actorId: admin.id })).toMatchObject({ ok: true, people: [{ userId: ana.id, outcome: "SENT" }] });
  });
});

describe("a corrected address", () => {
  it("is emailed at once while the old row is queued, and the old row is skipped", async () => {
    giveTitoEmail("typo@example.com");
    const share = ambag("Karaoke", [admin.id, tito.id]).of(tito.id);
    remind(share.id);
    update(share.id, { lastEmailedAt: NOW });
    giveTitoEmail("tito@example.com");
    expect(statement(share.id).lastEmailedAt).toBeNull();
    expect(outcomes(remind(share.id, at(1000)))).toEqual(["SENT"]);
    db.update(s.emailLogs).set({ nextAttemptAt: at(-HOUR) }).run();
    await runEmailQueue();
    expect(mail.sent.map((m) => m.to)).toEqual(["tito@example.com"]);
    expect(logs().map((e) => e.status).sort()).toEqual(["SENT", "SKIPPED"]);
  });

  it("is where Resend goes", async () => {
    giveTitoEmail("typo@example.com");
    const share = ambag("Karaoke", [admin.id, tito.id]).of(tito.id);
    remind(share.id);
    await runEmailQueue();
    giveTitoEmail("tito@example.com");
    expect(resendEmail(db, logs()[0].id, new Date(), admin.id)).toMatchObject({ ok: true });
    await runEmailQueue();
    expect(mail.sent.map((m) => m.to)).toEqual(["typo@example.com", "tito@example.com"]);
    expect(statement(share.id).lastEmailedAt).not.toBeNull();
  });
});

describe("messaged and who still owes", () => {
  it("records a copied message only on money still owed", () => {
    const bill = ambag("Karaoke", [admin.id, ana.id, tito.id]);
    const [a, t] = [bill.of(ana.id).id, bill.of(tito.id).id];
    update(t, { status: "PAID", outstandingMinor: 0 });
    expect(markMessaged(db, { statementIds: [a, t], actorId: ana.id })).toBe(false);
    expect(markMessaged(db, { statementIds: [a, t], actorId: admin.id, now: NOW })).toBe(true);
    expect(statement(a).lastMessagedAt).toEqual(NOW);
    expect(statement(t).lastMessagedAt).toBeNull();
    expect(logs()).toHaveLength(0);
  });

  it("lists people with their totals, overdue first", () => {
    const bill = ambag("Karaoke", [admin.id, ana.id, tito.id]);
    ambag("Beach trip", [admin.id, ana.id]);
    update(bill.of(tito.id).id, { dueAt: at(-48 * HOUR) });
    const list = listWhoStillOwes(db, { appUrl: "https://app.test" });
    expect(list.map((p) => [p.name, p.totalMinor, p.count, p.overdueCount, p.email, p.isGuest])).toEqual([
      ["Tito Boy", 20000, 1, 1, null, true],
      ["Ana", 40000, 2, 0, "ana@example.com", false],
    ]);
    expect(list[0].statements[0].link).toMatch(/^https:\/\/app\.test\/s\//);

    const [titos, anas] = list.map((p) => shareMessage({ ...p, dashboardLink: "https://app.test/dashboard" }, p.statements)!);
    expect(anas).not.toContain("Tito");
    expect(anas).not.toContain(list[0].statements[0].link);
    expect(titos).not.toContain("Ana");
    for (const own of list[1].statements) expect(titos).not.toContain(own.link);
  });
});
