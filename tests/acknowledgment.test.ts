import { beforeEach, describe, expect, it } from "vitest";
import { dueDateOf, issueDateOf } from "@/server/billing/dates";
import type { Db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { getAcknowledgment, getSharedAcknowledgment } from "@/server/payments/acknowledgment";
import { approvedPayments } from "@/server/payments/received";
import { createTestDb } from "./helpers/db";

let db: Db;
let ana: typeof s.users.$inferSelect;
let ben: typeof s.users.$inferSelect;
let statementId: string;
let other: string;

beforeEach(() => {
  db = createTestDb();
  ana = db.insert(s.users).values({ email: "ana@example.com", name: "Ana" }).returning().get();
  ben = db.insert(s.users).values({ email: "ben@example.com", name: "Ben" }).returning().get();
  const plan = db.insert(s.subscriptions).values({ name: "Spotify", refPrefix: "SPOT", feeMinor: 50000 }).returning().get();
  const add = (period: string) =>
    db
      .insert(s.statements)
      .values({ reference: `SPOT-${period}`, userId: ana.id, subscriptionId: plan.id, period, subscriptionName: "Spotify", amountMinor: 50000, outstandingMinor: 20000, currency: "PHP", issuedAt: issueDateOf(period, 1), dueAt: dueDateOf(period, 10) })
      .returning()
      .get().id;
  statementId = add("2026-10");
  other = add("2026-09");
});

const pay = (over: Partial<typeof s.payments.$inferInsert>) =>
  db
    .insert(s.payments)
    .values({ statementId, userId: ana.id, amountMinor: 30000, status: "APPROVED", source: "ADMIN", payerName: "Secret Payer", notes: "secret note", reviewedAt: new Date(), ...over })
    .returning()
    .get().id;

describe("payment acknowledgment", () => {
  it("shows an approved payment to its owner and its private link, never the payer's name or the admin's note", () => {
    const id = pay({ waivedMinor: 100 });
    const ack = getAcknowledgment(db, ana.id, id)!;
    expect(ack).toMatchObject({ memberName: "Ana", reference: "SPOT-2026-10", amountMinor: 30000, paidOn: null, method: null, status: "APPROVED", waivedMinor: 100, remainingMinor: 20000, transactionRef: null });
    expect(JSON.stringify(ack)).not.toMatch(/secret/i);
    expect(getSharedAcknowledgment(db, statementId, id)).toEqual(ack);
  });

  it("is not found for anyone or anything else", () => {
    const id = pay({});
    expect(getAcknowledgment(db, ben.id, id)).toBeNull();
    expect(getSharedAcknowledgment(db, other, id)).toBeNull();
    for (const over of [{ status: "PENDING" as const }, { status: "DECLINED" as const }, { amountMinor: 0, waivedMinor: 20000 }]) {
      const hidden = pay(over);
      expect(getAcknowledgment(db, ana.id, hidden)).toBeNull();
      expect(getSharedAcknowledgment(db, statementId, hidden)).toBeNull();
    }
  });

  it("shows a waiver recorded on its own once, on the newest payment", () => {
    const first = pay({ amountMinor: 10000, waivedMinor: 100, reviewedAt: new Date("2026-10-05T00:00:00Z") });
    const newest = pay({ amountMinor: 20000, reviewedAt: new Date("2026-10-06T00:00:00Z") });
    pay({ amountMinor: 0, waivedMinor: 19900 });
    pay({ amountMinor: 0, waivedMinor: 5000, status: "REVERSED" });
    expect(getAcknowledgment(db, ana.id, first)).toMatchObject({ waivedMinor: 100 });
    expect(getAcknowledgment(db, ana.id, newest)).toMatchObject({ waivedMinor: 19900 });
  });

  it("still opens a reversed payment, marked as such", () => {
    const id = pay({ status: "REVERSED", waivedMinor: 100 });
    expect(getAcknowledgment(db, ana.id, id)).toMatchObject({ status: "REVERSED", waivedMinor: 0, overpaidMinor: 0 });
  });
});

describe("payments listed on a member's or guest's page", () => {
  it("lists approved money oldest first, without the payer's name or the admin's note", () => {
    const later = pay({ submittedAt: new Date("2026-10-05T00:00:00Z") });
    const first = pay({ submittedAt: new Date("2026-10-01T00:00:00Z") });
    for (const over of [{ status: "PENDING" as const }, { status: "REVERSED" as const }, { amountMinor: 0, waivedMinor: 100 }]) pay(over);
    const rows = approvedPayments(db, statementId);
    expect(rows.map((r) => r.id)).toEqual([first, later]);
    expect(JSON.stringify(rows)).not.toMatch(/secret/i);
  });
});
