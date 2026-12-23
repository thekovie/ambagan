import { describe, expect, it } from "vitest";
import { readBill } from "@/lib/import/read-bill";
import type { ImportBill } from "@/lib/import/types";
import * as salo from "./helpers/salo-texts";

function read(text: string): ImportBill {
  const result = readBill(text);
  if (!result.ok) throw new Error(result.reason);
  return result.bill;
}
const amounts = (bill: ImportBill) => bill.people.map((p) => [p.name, p.amountMinor]);

describe.each([
  ["as copied", (t: string) => t],
  ["with collapsed spaces and trimmed indents", salo.mangled],
])("Salo text %s", (_, send) => {
  it("takes the amount after the last =, never the food or the service", () => {
    const bill = read(send(salo.PLAIN));
    expect(bill).toMatchObject({ source: "salo", title: "Agave", date: "Dec 17", totalMinor: 176043, openPoints: [], hasPayments: false, unused: [], items: null });
    expect(amounts(bill)).toEqual([["Ana", 58682], ["Liza", 58679], ["JD", 58682]]);
  });

  it("ignores = and pesos inside an adjustment's label, and reads payments and the receipt line", () => {
    const bill = read(send(salo.DISCOUNTS_AND_RECORD));
    expect(amounts(bill)).toEqual([["Ana", 102586], ["Liza", 88386], ["JD", 44828]]);
    expect(bill.totalMinor).toBe(235800);
    expect(bill.people.map((p) => [p.paidMinor, p.balanceMinor])).toEqual([[0, 102586], [86400, 1986], [30000, 14828]]);
    expect(bill.receiptNotes).toEqual(["Receipt total ₱3,000.00 · ₱642.00 more than Salo's total"]);
    expect(bill.openPoints).toEqual([]);
    expect(bill.hasPayments).toBe(true);
  });

  it("marks an unfinished bill with Salo's own words and leaves missing amounts blank", () => {
    const bill = read(send(salo.UNFINISHED));
    expect(amounts(bill)).toEqual([["Ana", 30000], ["Liza", null]]);
    expect(bill.totalMinor).toBeNull();
    expect(bill.openPoints).toEqual([
      "1 dish no price",
      "1 shared dish has no payer",
      "service charge not entered",
      "Service charge not entered yet, so these are food only.",
      "Not yet settled: Pancit ×1 (Liza), no price",
      "Not yet settled: ₱50 Siomai ×2 (Whole table)",
    ]);
    expect(bill.unused).toEqual([]);
  });

  it("reads an unsplit service charge, an unassigned adjustment and a pending change as unfinished", () => {
    expect(read(send(salo.UNSPLIT_SERVICE)).openPoints).toContain("Service charge not split yet, so these are food only.");
    const unassigned = read(send(salo.UNASSIGNED_ADJUSTMENT));
    expect(unassigned.openPoints).toEqual(["an adjustment isn't assigned", "Not assigned: Promotion discount −₱50.00"]);
    expect(amounts(unassigned)).toEqual([["Ana", 60289], ["Liza", 60287], ["JD", 30145]]);
    expect(read(send(salo.PENDING_CHANGE)).openPoints).toEqual(["a change is pending with the waiter", "Round 1: Sisig ×2 → ×1 (waiting for the waiter)"]);
  });

  it("reads paid and left, and flags an overpayment", () => {
    const bill = read(send(salo.PAID));
    expect(bill.people.map((p) => [p.name, p.paidMinor, p.balanceMinor, p.overpaid])).toEqual([
      ["Ana", 30000, 0, false],
      ["Liza", 5000, 15000, false],
      ["JD", 9000, 0, true],
    ]);
  });

  it("reads who ordered what as dishes with nobody's amount", () => {
    const bill = read(send(salo.ORDERS));
    expect(bill).toMatchObject({ source: "salo", title: "Agave", date: "Dec 17", totalMinor: null, openPoints: [] });
    expect(bill.people.map((p) => [p.name, p.amountMinor, p.dishes])).toEqual([["Ana", null, 2], ["Liza", null, 2], ["JD", null, 1]]);
    expect(bill.items).toEqual([
      { label: "Sisig ×2", sharedBy: [0] },
      { label: "Halo-halo (Less ice) ×1", sharedBy: [1] },
      { label: "Pancit ×1", sharedBy: [1, 2] },
      { label: "Lumpia ×1", sharedBy: [] },
      { label: "Crispy Pata ×1", sharedBy: "all" },
      { label: "Rice ×3", sharedBy: [] },
    ]);
  });

  it("turns the waiter's ticket away", () => {
    expect(readBill(send(salo.WAITER_TICKET))).toEqual({ ok: false, reason: "waiter-ticket", message: "This is an order for the waiter. Copy the KKB summary instead." });
  });
});

describe("Salo details", () => {
  it("splits at the first peso sign, keeps (left) and (2) for show and drops them for matching", () => {
    const bill = read("Dinner · at home · Sat, Nov 7\n\nAna (2)  ₱10.00\nBen (left)  ₱20.00 so far\nMade with Salo");
    expect(bill.title).toBe("Dinner · at home");
    expect(bill.people.map((p) => [p.name, p.matchName])).toEqual([["Ana (2)", "Ana"], ["Ben (left)", "Ben"]]);
    expect(bill.openPoints).toEqual(["Some amounts aren't final yet."]);
  });

  it("skips chat text above the heading and treats balances it can't know as unknown", () => {
    const bill = read("here you go!\n" + salo.PAID.replace("paid ₱50.00 · ₱150.00 left", "paid ₱50.00 · balance waits for prices"));
    expect(bill.title).toBe("Agave");
    expect(bill.people[1]).toMatchObject({ paidMinor: 5000, balanceMinor: null });
  });

  it("cuts a long dish name but keeps the count", () => {
    const bill = read(`T · Dec 1\nWho ordered what (round 1)\n\nAna: 2 items\n  ${"x".repeat(200)} ×2\nMade with Salo`);
    expect(bill.items![0].label).toHaveLength(60);
    expect(bill.items![0].label.endsWith(" ×2")).toBe(true);
  });
});
