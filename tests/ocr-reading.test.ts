import { describe, expect, it } from "vitest";
import { parseReceipt } from "@/lib/ocr/parse";

const receipt = (...lines: string[]) => parseReceipt(lines.join("\n"));
const DATE = "Oct 10, 2026 4:25 PM";

describe("receipts that used to be read wrong with high confidence", () => {
  it("takes the amount sent, not the total that includes the fee", () => {
    const r = receipt("BPI", "Transfer amount PHP 500.00", "Transfer fee PHP 15.00", "Total amount PHP 515.00", DATE);
    expect(r.amountMinor).toEqual({ value: 50000, confidence: "high" });
    expect(receipt("Maya", "Amount ₱500.00", "Fee ₱15.00", "Total ₱515.00").amountMinor.value).toBe(50000);
  });

  it("uses total minus fee, unsure, when only those two are printed", () => {
    expect(receipt("SeaBank", "Total PHP 515.00", "Fee PHP 15.00").amountMinor).toEqual({ value: 50000, confidence: "medium" });
  });

  it("works back from the amount deducted when nothing else is printed", () => {
    expect(receipt("BDO", "Total amount deducted PHP 515.00", "Service charge PHP 15.00").amountMinor).toEqual({ value: 50000, confidence: "medium" });
  });

  it("keeps a hyphenated reference whole", () => {
    expect(receipt("BDO", "InstaPay Reference No. IP-20261010-778812", DATE).reference.value).toBe("IP-20261010-778812");
  });

  it("does not take the next label when the reference is blank", () => {
    expect(receipt("Maya", "Reference ID", "Transaction Date", DATE).reference).toEqual({ value: null, confidence: "none" });
  });

  it.each(["+639171234567", "0917 123 4567", "Oct 10, 2026", "10/10/2026", "PHP 1,250.00"])("does not take %s as a reference", (value) => {
    expect(receipt("GCash", "Ref No.", value).reference.value).toBeNull();
  });

  it("joins a reference wrapped onto a second line", () => {
    expect(receipt("Maya", "Reference ID", "8c1f-44ab-92de-", "7b05", DATE).reference.value).toBe("8c1f-44ab-92de-7b05");
    expect(receipt("UnionBank", "Reference Number UBPH20261010IPY77", "83412009AB", DATE).reference.value).toBe("UBPH20261010IPY7783412009AB");
  });

  it("names the app in the header, not the one the money went to", () => {
    expect(receipt("GoTyme Bank", "Transfer to GCash", "Amount PHP 320.00").sendingApp).toBe("GoTyme");
    expect(receipt("BDO Online", "Send to", "Maya Wallet").sendingApp).toBe("BDO");
    expect(receipt("Transfer to GCash", "Amount PHP 320.00").sendingApp).toBeNull();
  });

  it.each([
    ["SeaBank", "MariBank"],
    ["BPI", "BPI"],
    ["UnionBank", "UnionBank"],
    ["RCBC", "RCBC"],
    ["Metrobank", "Metrobank"],
    ["Landbank", "Landbank"],
  ])("recognises %s", (header, app) => {
    expect(receipt(header, "Amount PHP 1.00").sendingApp).toBe(app);
  });

  it.each(["Transfer failed", "Transaction unsuccessful", "Status: Pending", "Your transfer is being processed"])("warns first about: %s", (status) => {
    const r = receipt("GCash", status, "Ref No. 7034 512 840193");
    expect(r.warnings[0]).toMatch(/failed|pending/i);
    expect(r.reference.value).toBe("7034512840193");
  });

  it("does not mistake a processing fee for a pending transfer", () => {
    expect(receipt("Maya", "Processing fee ₱0.00", "Transfer successful").warnings.join(" ")).not.toMatch(/pending/i);
  });

  it.each(["Confirmation Number", "Ref N0.", "Ref #", "Trace No.", "PESONet Reference", "Transaction Number"])("reads the label %s", (label) => {
    expect(receipt("BPI", `${label} AB12345678`).reference.value).toBe("AB12345678");
  });
});

describe("reference rules", () => {
  it("never cuts a long reference", () => {
    const long = `AB${"1234567890".repeat(4)}`;
    expect(receipt("UnionBank", `Reference Number ${long}`).reference.value).toBe(long);
  });

  it("leaves a reference over 64 characters empty and says so", () => {
    const r = receipt("UnionBank", `Reference Number ${"A1".repeat(33)}`);
    expect(r.reference.value).toBeNull();
    expect(r.warnings.join(" ")).toMatch(/too long/i);
  });

  it("corrects look-alikes only for a format known to be digits", () => {
    expect(receipt("GCash", "Ref No. 7O34 5I2 B4O1S3").reference).toEqual({ value: "7034512840153", confidence: "medium" });
    expect(receipt("Maya", "Reference ID 7O345I2B4O1S3").reference.value).toBe("7O345I2B4O1S3");
  });

  it("is not sure of a GCash number with the wrong count of digits", () => {
    expect(receipt("GCash", "Ref No. 7034 512 84019").reference.confidence).toBe("low");
  });

  it("stops before a date printed on the same line", () => {
    expect(receipt("GCash", `Ref No. 7034 512 840193 ${DATE}`).reference.value).toBe("7034512840193");
  });
});
