import { describe, expect, it } from "vitest";
import { applyReceipt, type PaymentFields } from "@/lib/ocr/apply";
import { parseReceipt } from "@/lib/ocr/parse";
import { GCASH, UNRELATED_TEXT } from "./fixtures/receipts";

const APPS = ["GCash", "Maya"];
const empty: PaymentFields = { destination: "", app: "GCash", appOther: "", amount: "350.00", reference: "", date: "2026-10-01T10:00", notes: "" };

describe("what a scan offers instead of filling", () => {
  it("offers nothing from a shop receipt", () => {
    expect(applyReceipt(empty, parseReceipt(UNRELATED_TEXT), APPS)).toEqual({ fields: empty, detected: [], offers: {} });
  });

  it("still offers an unsure reference from an app it doesn't know", () => {
    const { offers, fields } = applyReceipt(empty, parseReceipt("Some Bank\nAmount PHP 500.00\nReference Number AB12345678"), APPS);
    expect(offers).toEqual({ reference: "AB12345678" });
    expect(fields).toEqual(empty);
  });

  it("offers a sure value where the person typed their own", () => {
    const { offers, fields } = applyReceipt({ ...empty, amount: "123.45" }, parseReceipt(GCASH), APPS, new Set(["amount"]));
    expect(offers).toEqual({ amount: "75.50" });
    expect(fields.amount).toBe("123.45");
  });
});

describe("amount and fee on one line", () => {
  it("reads the amount sent, not the fee or the total", () => {
    const parsed = parseReceipt("Maya\nAmount PHP 500.00 Fee PHP 15.00\nTotal PHP 515.00");
    expect(parsed.amountMinor).toEqual({ value: 50000, confidence: "high" });
  });
});
