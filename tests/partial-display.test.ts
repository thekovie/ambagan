import { describe, expect, it } from "vitest";
import { entryLine, paymentNotice, reversedNotice } from "@/lib/payment-entry";
import { isPartlyPaid, owedWithout, receivedLine } from "@/lib/settlement";
import { shownStatus, stickerProps, type StatementLike } from "@/lib/statement-view";

const NOW = new Date("2026-10-05T04:00:00Z");
const AFTER_DUE = new Date("2026-10-20T04:00:00Z");

const statement: StatementLike = {
  reference: "SPOT-202610-AAAAAA",
  period: "2026-10",
  status: "UNPAID",
  subscriptionName: "Spotify",
  amountMinor: 50000,
  outstandingMinor: 20000,
  receivedMinor: 30000,
  currency: "PHP",
  dueAt: new Date("2026-10-10T15:59:00Z"),
  cancelledAt: null,
};

describe("partly paid", () => {
  it("needs money received and a balance still owed", () => {
    expect(isPartlyPaid(statement)).toBe(true);
    expect(isPartlyPaid({ ...statement, outstandingMinor: 0 })).toBe(false);
    expect(isPartlyPaid({ ...statement, outstandingMinor: 50000, receivedMinor: 0 })).toBe(false);
    expect(receivedLine({ receivedMinor: 30000, outstandingMinor: 20000 }, "PHP")).toBe("Received ₱300.00 · ₱200.00 left");
  });

  it("replaces Unpaid only: overdue and under verification win", () => {
    expect(shownStatus(statement, NOW)).toBe("PARTLY_PAID");
    expect(shownStatus(statement, AFTER_DUE)).toBe("OVERDUE");
    expect(shownStatus({ ...statement, status: "UNDER_VERIFICATION" }, NOW)).toBe("UNDER_VERIFICATION");
  });

  it("puts what is left on the sticker, overdue or not", () => {
    for (const now of [NOW, AFTER_DUE]) {
      expect(stickerProps(statement, now)).toMatchObject({ amountMinor: 20000, paidLine: "₱300.00 of ₱500.00 paid" });
    }
    const untouched = stickerProps({ ...statement, outstandingMinor: 50000, receivedMinor: 0 }, NOW);
    expect(untouched.amountMinor).toBe(50000);
    expect(untouched.paidLine).toBeUndefined();
  });

  it("works out what undoing one row would leave owed from the other approved rows", () => {
    const rows = [
      { id: "a", status: "APPROVED", amountMinor: 30000, waivedMinor: 0 },
      { id: "b", status: "APPROVED", amountMinor: 0, waivedMinor: 20000 },
      { id: "c", status: "REVERSED", amountMinor: 50000, waivedMinor: 0 },
    ];
    expect(owedWithout(50000, rows, "a")).toBe(30000);
    expect(owedWithout(50000, rows, "b")).toBe(20000);
  });
});

describe("payment rows in words", () => {
  const row = { amountMinor: 30000, waivedMinor: 0, method: "Cash", date: new Date("2026-12-20T04:00:00Z"), recordedAt: new Date("2026-12-23T04:00:00Z"), source: "ADMIN" as const };

  it("never invents a date or a method", () => {
    expect(entryLine(row, "PHP")).toBe("₱300.00 · Cash · Dec 20");
    expect(entryLine({ ...row, method: null, date: null }, "PHP")).toBe("₱300.00 · Not specified · Recorded Dec 23");
  });

  it("calls a row without money a waiver, never ₱0.00", () => {
    expect(entryLine({ ...row, amountMinor: 0, waivedMinor: 20000, method: null, date: null }, "PHP")).toBe("Waived ₱200.00 · Recorded Dec 23");
  });

  it("tells a member or guest why the newest row was undone", () => {
    expect(reversedNotice({ status: "REVERSED", amountMinor: 30000, reversalReason: "Wrong person." })).toBe("The admin reversed your last payment: Wrong person.");
    expect(reversedNotice({ status: "REVERSED", amountMinor: 0, reversalReason: "Mistake" })).toBe("The admin undid a waiver: Mistake.");
    expect(reversedNotice({ status: "APPROVED", amountMinor: 30000, reversalReason: null })).toBeNull();
    expect(reversedNotice(null)).toBeNull();
  });
});

describe("paymentNotice", () => {
  const latest = { status: "PENDING", amountMinor: 30000, declineReason: null, reversalReason: null, submittedAt: new Date("2026-12-20T04:00:00Z") };
  const input = { status: "UNPAID" as const, latest, receivedMinor: 0, outstandingMinor: 20000, currency: "PHP" };

  it("says a report is waiting", () => {
    expect(paymentNotice({ ...input, status: "UNDER_VERIFICATION" })).toEqual({
      tone: "wait",
      text: "You reported ₱300.00 on Dec 20. The admin will check that the money arrived.",
    });
  });

  it("gives the reason for a decline, once, with the way to send it again", () => {
    const declined = { ...latest, status: "DECLINED", amountMinor: 29900, declineReason: "I can't see it." };
    expect(paymentNotice({ ...input, status: "OVERDUE", latest: declined })).toEqual({
      tone: "warn",
      text: "Your ₱299.00 report was declined: I can't see it.",
      next: "resubmit",
    });
  });

  it("says what was confirmed and what is left, but never ₱0.00 confirmed after a waiver", () => {
    const approved = { ...latest, status: "APPROVED" };
    expect(paymentNotice({ ...input, latest: approved, receivedMinor: 30000 })).toEqual({
      tone: "done",
      text: "₱300.00 confirmed. ₱200.00 left.",
      next: "acknowledgment",
    });
    expect(paymentNotice({ ...input, latest: { ...approved, amountMinor: 0 } })).toBeNull();
  });

  it("thanks a settled share, repeats a reversal, and says nothing otherwise", () => {
    expect(paymentNotice({ ...input, status: "PAID" })?.text).toBe("All settled. Thank you for chipping in!");
    const reversed = { ...latest, status: "REVERSED", reversalReason: "Bounced" };
    expect(paymentNotice({ ...input, latest: reversed })).toEqual({ tone: "warn", text: "The admin reversed your last payment: Bounced.", next: "resubmit" });
    expect(paymentNotice({ ...input, latest: { ...reversed, amountMinor: 0 } })?.next).toBeUndefined();
    expect(paymentNotice({ ...input, latest: null })).toBeNull();
    expect(paymentNotice({ ...input, status: "CANCELLED" })).toBeNull();
  });
});
