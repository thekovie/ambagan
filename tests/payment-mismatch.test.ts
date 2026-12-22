import { describe, expect, it } from "vitest";
import { describeMismatch } from "@/lib/payment-mismatch";
import { refusalMessage } from "@/server/payments/form-data";

describe("describeMismatch", () => {
  it("describes a shortfall without settling it", () => {
    const m = describeMismatch(25000, 20000, "PHP");
    expect(m).toMatchObject({ kind: "WAIVED_SHORTFALL", differenceMinor: 5000, differenceLabel: "₱50.00 short" });
    expect(m.consequence).toBe("₱50.00 less than they owe");
    expect(m.confirmLabel).toBe("Sure? Approve");
  });

  it("says on the confirm button what the choice will do", () => {
    expect(describeMismatch(25000, 20000, "PHP", "WAIVE").confirmLabel).toBe("Sure? Waive ₱50.00 and mark paid");
    expect(describeMismatch(25000, 20000, "PHP", "OWED").confirmLabel).toBe("Sure? Record ₱200.00, ₱50.00 still owed");
  });

  it("describes an overpayment as accepted, not credited", () => {
    const m = describeMismatch(25000, 27000, "PHP");
    expect(m).toMatchObject({ kind: "ACCEPTED_OVERPAYMENT", differenceMinor: 2000, differenceLabel: "₱20.00 over" });
    expect(m.consequence).toContain("recorded as overpaid");
    expect(m.consequence).toContain("isn't tracked as credit");
    expect(m.confirmLabel).toBe("Sure? Accept ₱20.00 extra and mark paid");
  });

  it("formats four-digit amounts with separators", () => {
    expect(describeMismatch(500000, 123400, "PHP").differenceLabel).toBe("₱3,766.00 short");
  });
});

describe("refusalMessage", () => {
  it("keeps the NOT_PAYABLE sentence and adds the per-surface line", () => {
    expect(refusalMessage("NOT_PAYABLE", "history")).toContain("isn't waiting for a payment any more.");
    expect(refusalMessage("NOT_PAYABLE", "history")).toContain("check History");
    expect(refusalMessage("NOT_PAYABLE", "reload")).toContain("reload this page");
    expect(refusalMessage("NOT_FOUND", "reload")).toBe("We couldn't find that statement.");
  });
});
