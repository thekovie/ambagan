import { afterEach, describe, expect, it, vi } from "vitest";
import { clearScanned, type PaymentFields } from "@/lib/ocr/apply";
import { lineText } from "@/lib/ocr/engine";
import { parseReceipt } from "@/lib/ocr/parse";
import { scanReceipt } from "@/lib/ocr/scan-receipt";

const passes = vi.hoisted(() => ({ page: "", other: "" }));
vi.mock("@/lib/ocr/engine", async (original) => ({
  ...(await original<typeof import("@/lib/ocr/engine")>()),
  openReader: async () => ({
    read: async (_image: Blob, mode = "page") => ({ text: mode === "page" ? passes.page : passes.other, lines: [] }),
    close: () => undefined,
  }),
}));
vi.mock("@/lib/ocr/image", async (original) => ({
  ...(await original<typeof import("@/lib/ocr/image")>()),
  decodeImage: async () => ({ close: () => undefined }),
  renderImage: async () => ({ blob: new Blob(), height: 100 }),
}));
afterEach(() => Object.assign(passes, { page: "", other: "" }));

describe("a fee is never mistaken for the amount sent", () => {
  it.each([
    ["Amount 500.00 Fee: 15.00", "Total 515.00"],
    ["Amount 500.00 · Fee ₱15.00", "Total 515.00"],
    ["Amount PHP 500 Fee PHP 15", "Total PHP 515"],
    ["Amount (excluding fee) PHP 500.00", "Total PHP 515.00"],
    ["Amount 500.00", "Fee 15.00", "Total Amount Sent PHP 515.00"],
    ["Transfer fees PHP 15.00", "Total PHP 515.00"],
    ["Fee PHP 15.00 Amount PHP 500.00", "Total PHP 515.00"],
    ["Amount charged PHP 515.00", "Transfer fee PHP 15.00"],
    ["Fee amount ₱15.00", "Amount ₱500.00"],
    ["Fee amount ₱15.00", "Total ₱515.00"],
    ["Total ₱500.00", "Discount amount ₱50.00"],
    ["Total ₱500.00", "Cashback amount ₱5.00"],
    ["Total ₱500.00", "Message: amount 200.00 for food"],
    ["Total ₱500.00", "Message: reg fee 100.00"],
    ["Total ₱500.00", "Notes", "amount 200.00 for food"],
  ])("%s / %s", (...lines) => {
    expect(parseReceipt(["Maya", ...lines].join("\n")).amountMinor.value).toBe(50000);
  });
});

describe("an empty message field doesn't hide the row printed under it", () => {
  it.each([
    ["Total PHP 515.00", "Remarks", "Service fee PHP 15.00"],
    ["Total PHP 515.00", "Remarks -", "Service fee PHP 15.00"],
    ["Total PHP 515.00", "Remarks", "Transfer fee", "PHP 15.00"],
    ["Notes", "Amount PHP 500.00", "Total PHP 515.00"],
    ["Notes", "Total PHP 500.00"],
    ["Notes", "You sent PHP 500.00"],
    ["Notes", "Transfer amount PHP 500.00"],
  ])("%s / %s / %s", (...lines) => {
    expect(parseReceipt(["UnionBank", ...lines].join("\n")).amountMinor.value).toBe(50000);
  });

  it.each(["reg fee 100.00", "fee 100.00", "total 1500.00"])("still ignores the message %s below its label", (message) => {
    expect(parseReceipt(`UnionBank\nTotal PHP 500.00\nMessage\n${message}`).amountMinor).toEqual({ value: 50000, confidence: "high" });
    expect(parseReceipt(`UnionBank\nPHP 500.00\nMessage\n${message}`).amountMinor).toEqual({ value: 50000, confidence: "medium" });
  });
});

describe("with no readable main amount, other money on the receipt isn't filled instead", () => {
  it.each([
    ["Cashback earned ₱5.00"],
    ["Cashback earned", "₱5.00"],
    ["Voucher applied ₱50.00"],
    ["Message: 200.00 for food"],
    ["Message", "200.00 for food"],
    ["Available Balance", "₱2,000.00"],
    ["Discount", "- ₱50.00"],
    ["Amount", "Fee", "PHP 500.00", "PHP 15.00"],
    ["Amount", "Fee", "Remarks", "PHP 500.00", "PHP 15.00"],
  ])("%s %s", (...lines) => {
    expect(parseReceipt(["Maya", "Sent money", "to Juan", ...lines, "Reference ID 4f9a1c2e8b7d"].join("\n")).amountMinor.value).toBeNull();
  });

  it.each([
    "Reference No. AB1234567890",
    "Coffee Project",
    "Maria Refugio",
    "Paid using GCash balance",
    "No transfer fee",
    "BPI Rewards",
  ])("keeps the main amount printed under %s", (above) => {
    expect(parseReceipt(`Maya\nSent money to\n${above}\n₱500.00\nCashback earned ₱5.00`).amountMinor).toEqual({ value: 50000, confidence: "medium" });
  });

  it("still reads the one amount that is printed", () => {
    expect(parseReceipt("Maya\nSent money\n₱500.00\nto Juan\nCashback earned ₱5.00\nMessage: 200.00 for food").amountMinor).toEqual({ value: 50000, confidence: "medium" });
  });
});

describe("a reference that may be cut short is offered, never filled", () => {
  it.each([
    ["grouped with a letters-only group", "Maya\nReference ID 4F9A 1C2E BDFA"],
    ["a stray space before the last digit", "MariBank\nReference Number MB261010412598 7"],
    ["wrapped early", "UnionBank\nReference Number UBPH20261010IP\nY7783412"],
  ])("%s", (_name, text) => {
    expect(parseReceipt(text).reference).toMatchObject({ value: expect.any(String), confidence: "low" });
  });

  it.each([
    ["BPI", "BPI20261010483920", "\n2026-10-10"],
    ["BPI", "BPI20261010483920", " 10-Oct-2026"],
    ["MariBank", "MB261010412598700", "\n10-Oct-2026"],
    ["UnionBank", "UB1234567890123456", "\n10-10-2026"],
  ])("%s: does not take the date after %s as part of it", (bank, reference, date) => {
    expect(parseReceipt(`${bank}\nReference Number ${reference}${date}`).reference).toEqual({ value: reference, confidence: "high" });
  });

  it("keeps a reference whose groups look like a month", () => {
    expect(parseReceipt("Maya\nReference ID 4f9a1c2e-10-dec4-8b7d").reference.value).toBe("4f9a1c2e-10-dec4-8b7d");
  });

  it("reads a value stuck to its label", () => {
    expect(parseReceipt("GCash\nRef No7034 512 840193").reference.value).toBe("7034512840193");
    expect(parseReceipt("Maya\nReference ID4f9a1c2e8b7d").reference.value).toBe("4f9a1c2e8b7d");
  });
});

describe("look-alike letters are only corrected into a complete GCash number", () => {
  it.each([
    ["GCash named as the bank", "Security Bank\nBank: GCash\nReference No. SB12345678"],
    ["GCash under the recipient", "Security Bank\nTransfer to\nKOVIE D.\nGCash\nReference No. SB12345678"],
  ])("%s", (_name, text) => {
    expect(parseReceipt(text)).toMatchObject({ provider: "UNKNOWN", reference: { value: "SB12345678", confidence: "low" } });
  });

  it("leaves an InstaPay reference on a GCash receipt as printed, and asks", () => {
    expect(parseReceipt("GCash\nInstaPay Reference No. B12345678").reference).toEqual({ value: "B12345678", confidence: "low" });
    expect(parseReceipt("GCash\nRef No. 703451284019").reference.confidence).toBe("low");
  });
});

describe("the sending app is still recognised near a destination", () => {
  it.each([
    ["GCASH", "Express Send\nSent to\n+63 917 123 4567\nSent via GCash\nAmount 500.00"],
    ["GCASH", "Sent to\nJUAN D.\nvia GCash\nAmount 500.00"],
    ["GOTYME", "Transfer to GCash\nGoTyme Bank\n₱500.00"],
  ])("%s", (provider, text) => {
    expect(parseReceipt(text).provider).toBe(provider);
  });
});

describe("scanReceipt", () => {
  it("only offers a reference that a later pass finds on an unrecognised receipt", async () => {
    Object.assign(passes, { page: "SM Supermarket\nTotal 346.00", other: "Reference No. 000123456789" });
    const scan = await scanReceipt(new File([], "x.png"), new AbortController().signal, () => undefined);
    expect(scan.reference).toEqual({ value: "000123456789", confidence: "low" });
  });
});

describe("scanning another receipt", () => {
  const initial: PaymentFields = { destination: "m", app: "GCash", appOther: "", amount: "350.00", reference: "", date: "2026-10-01T10:00", notes: "" };

  it("drops what the previous receipt filled, but keeps what the person typed", () => {
    const fields = { ...initial, reference: "7034512840193", amount: "123.45" };
    expect(clearScanned(fields, ["reference", "amount"], new Set(["amount"]), initial)).toEqual({ ...initial, amount: "123.45" });
  });
});

describe("the app's own rows under an empty note are read", () => {
  it.each(["Transaction Amount", "Amount Transferred", "Sent Amount", "Payment Amount", "Amount Debited", "Amount (PHP)", "You've sent", "You’ve sent"])("%s", (label) => {
    for (const row of [`${label} PHP 500.00`, `${label}\nPHP 500.00`]) {
      expect(parseReceipt(`UnionBank\nNotes\n${row}\nReference Number UB12345678`).amountMinor.value).toBe(50000);
    }
  });

  it("still ignores a message that only starts like one", () => {
    expect(parseReceipt("Maya\nSent money\nNotes\nPayment amount for March 200.00").amountMinor.value).toBeNull();
    expect(parseReceipt("Maya\nSent money\nNotes\nsent amount 200.00").amountMinor.value).toBeNull();
  });

  it("takes what was sent over a total when the receipt says You've sent", () => {
    expect(parseReceipt("Maya\nYou've sent ₱500.00\nTotal ₱515.00").amountMinor.value).toBe(50000);
  });
});

describe("an icon printed after a reference", () => {
  const word = (text: string, x0: number, x1: number, height = 20) => ({ text, bbox: { x0, x1, y0: 100 - height, y1: 100 } });
  const reference = [word("Reference", 0, 90), word("No.", 96, 120), word("UB12345678", 300, 420)];

  it("is dropped when it is taller than the text and stands apart", () => {
    expect(lineText([...reference, word("ID", 430, 462, 32)])).toBe("Reference No. UB12345678");
    expect(lineText([word("4F9A", 0, 50), word("1C2E", 56, 106), word("(1)", 120, 150, 30)])).toBe("4F9A 1C2E");
  });

  it.each([
    ["a letter as tall as the reference", word("X", 430, 442, 21)],
    ["a tall character touching the reference", word("7]", 423, 440, 32)],
    ["a longer group", word("AB12", 430, 480, 32)],
  ])("keeps %s, which may belong to it", (_name, last) => {
    expect(lineText([...reference, last])).toBe(`Reference No. UB12345678 ${last.text}`);
  });

  it("keeps a large amount beside a small label", () => {
    expect(lineText([word("Sent", 0, 40), word("₱75", 60, 110, 40)])).toBe("Sent ₱75");
  });
});
