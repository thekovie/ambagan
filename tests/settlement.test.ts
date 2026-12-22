import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { settlementNote, settlementOf, settlementTotals } from "@/lib/settlement";
import { createBill, getBillDetail, listBills } from "@/server/bills";
import { listStatements } from "@/server/billing/statements";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { settlementFor } from "@/server/payments/received";
import { submitPayment } from "@/server/payments/submit";
import { approvePayment, declinePayment } from "@/server/payments/verify";
import { createTestDbWithMethod } from "./helpers/db";

const st = (over: Partial<Parameters<typeof settlementOf>[0]> = {}) =>
  settlementOf({ status: "PAID", amountMinor: 50000, outstandingMinor: 0, receivedMinor: 50000, ...over });

describe("settlementOf", () => {
  it("counts the money received, not the statement amount, when less was accepted", () => {
    expect(st({ receivedMinor: 40000 })).toMatchObject({ receivedMinor: 40000, waivedMinor: 10000, overpaidMinor: 0 });
  });

  it("reports the extra when more was accepted", () => {
    expect(st({ receivedMinor: 55000 })).toMatchObject({ receivedMinor: 55000, waivedMinor: 0, overpaidMinor: 5000 });
  });

  it("has nothing waived or overpaid for an exact or an unpaid statement", () => {
    expect(st()).toMatchObject({ waivedMinor: 0, overpaidMinor: 0 });
    expect(st({ status: "UNPAID", outstandingMinor: 50000, receivedMinor: 0 })).toMatchObject({ waivedMinor: 0, overpaidMinor: 0, awaitingMinor: 0 });
  });

  it("keeps a balance under verification apart from money received", () => {
    expect(st({ status: "UNDER_VERIFICATION", outstandingMinor: 50000, receivedMinor: 0 })).toMatchObject({ receivedMinor: 0, awaitingMinor: 50000 });
  });

  it("collects and waives nothing on a cancelled statement", () => {
    expect(st({ status: "CANCELLED", receivedMinor: 0 })).toEqual({
      collectibleMinor: 0, receivedMinor: 0, outstandingMinor: 0, awaitingMinor: 0, waivedMinor: 0, overpaidMinor: 0,
    });
  });
});

describe("settlementNote", () => {
  it("explains only a payment that differed", () => {
    expect(settlementNote(st({ receivedMinor: 40000 }), "PHP")).toBe("Received ₱400.00 · ₱100.00 waived");
    expect(settlementNote(st({ receivedMinor: 55000 }), "PHP")).toBe("Received ₱550.00 · ₱50.00 overpaid");
    expect(settlementNote(st(), "PHP")).toBeNull();
  });
});

describe("collected amounts from real payments", () => {
  let db: Db;
  let ids: Record<"admin" | "ana" | "ben" | "carl" | "dana" | "ely", string>;
  let billId: string;
  let refs = 0;

  beforeEach(() => {
    db = createTestDbWithMethod();
    const add = (name: string, role: "ADMIN" | "MEMBER" = "MEMBER") =>
      db.insert(s.users).values({ email: `${name}@example.com`, name, role }).returning().get().id;
    ids = { admin: add("admin", "ADMIN"), ana: add("ana"), ben: add("ben"), carl: add("carl"), dana: add("dana"), ely: add("ely") };
    billId = crypto.randomUUID();
    const result = createBill(db, {
      billId,
      title: "Dinner",
      dueDate: "2099-01-01",
      split: { v: 1, method: "EQUAL", totalMinor: 300000, participants: Object.values(ids) },
      actorId: ids.admin,
    });
    expect(result.ok).toBe(true);
  });

  const statementOf = (userId: string) =>
    db.select().from(s.statements).where(eq(s.statements.userId, userId)).get()!;

  function report(userId: string, amountMinor: number): string {
    const result = submitPayment(db, {
      userId,
      input: {
        statementId: statementOf(userId).id,
        destinationMethodId: db.select().from(s.paymentMethods).get()!.id,
        sendingApp: "GCash",
        amountMinor,
        transactionRef: `REF00000${++refs}`,
        transactionDate: new Date(),
        notes: null,
      },
    });
    if (!result.ok) throw new Error(result.error);
    return result.payment.id;
  }

  const pay = (userId: string, amountMinor: number) =>
    expect(approvePayment(db, { paymentId: report(userId, amountMinor), adminId: ids.admin, rest: "WAIVE", adjustmentNote: "Agreed" }).ok).toBe(true);

  it("adds up approved payments across less, more, exact, waiting and unpaid shares", () => {
    pay(ids.ana, 40000);
    pay(ids.ben, 55000);
    pay(ids.carl, 50000);
    report(ids.dana, 50000);
    const { rows } = getBillDetail(db, billId)!;
    expect(settlementTotals(rows)).toEqual({
      collectibleMinor: 250000, receivedMinor: 145000, outstandingMinor: 100000, awaitingMinor: 50000, waivedMinor: 10000, overpaidMinor: 5000,
    });
  });

  it("never counts a declined report", () => {
    declinePayment(db, { paymentId: report(ids.ana, 50000), adminId: ids.admin, reason: "Not received" });
    expect(settlementTotals(getBillDetail(db, billId)!.rows).receivedMinor).toBe(0);
  });

  it("shows the same received amount on the statement list and a single statement", () => {
    pay(ids.ana, 40000);
    expect(listStatements(db, { userId: ids.ana })[0].receivedMinor).toBe(40000);
    expect(settlementFor(db, statementOf(ids.ana))).toMatchObject({ receivedMinor: 40000, waivedMinor: 10000 });
  });

  it("does not count someone taken out of the ambag in the list", () => {
    db.update(s.statements).set({ status: "CANCELLED", outstandingMinor: 0 }).where(eq(s.statements.userId, ids.ely)).run();
    expect(listBills(db)[0]).toMatchObject({ statementCount: 4, openCount: 4 });
  });
});
