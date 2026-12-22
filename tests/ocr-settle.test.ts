import { describe, expect, it } from "vitest";
import { applyReceipt, type PaymentFields } from "@/lib/ocr/apply";
import { bounded, OcrCancelledError, OcrTimeoutError } from "@/lib/ocr/engine";
import { flattenRows } from "@/lib/ocr/image";
import { parseReceipt, type Confidence, type Field } from "@/lib/ocr/parse";
import { settleReference } from "@/lib/ocr/scan-receipt";
import { GCASH } from "./fixtures/receipts";

const read = (value: string | null, confidence: Confidence = value ? "high" : "none"): Field<string> => ({ value, confidence });

describe("settleReference", () => {
  it("trusts a known format on one pass", () => {
    expect(settleReference(read("7034512840193"), [], true)).toEqual(read("7034512840193"));
  });

  it("needs two agreeing passes to stay high without a known format", () => {
    expect(settleReference(read("AB12345678"), [read("ab-12345678")], false)).toEqual(read("AB12345678"));
    expect(settleReference(read("AB12345678"), [read(null)], false).confidence).toBe("medium");
  });

  it("is unsure when the passes disagree, or one reading came from a poor line", () => {
    expect(settleReference(read("BPI120261010483920"), [read("BPI20261010483920")], false).confidence).toBe("low");
    expect(settleReference(read("AB12345678"), [], false, 40).confidence).toBe("low");
  });

  it("prefers a second look that fits the known format", () => {
    expect(settleReference(read("703451284019", "medium"), [read("7034512840193")], true)).toEqual(read("7034512840193"));
  });

  it("takes a value only a later pass found, to be checked unless two agree", () => {
    expect(settleReference(read(null), [read("AB12345678")], false).confidence).toBe("medium");
    expect(settleReference(read(null), [read("AB12345678"), read("AB12345678")], false).confidence).toBe("high");
    expect(settleReference(read(null), [read("AB12345678", "low")], false).confidence).toBe("low");
  });
});

describe("bounded", () => {
  const never = new Promise<never>(() => {});

  it("rejects at once when cancelled, even though the work never settles", async () => {
    const controller = new AbortController();
    const waiting = bounded(never, 60_000, controller.signal);
    controller.abort();
    await expect(waiting).rejects.toBeInstanceOf(OcrCancelledError);
    await expect(bounded(never, 60_000, controller.signal)).rejects.toBeInstanceOf(OcrCancelledError);
  });

  it("gives up after the limit", async () => {
    await expect(bounded(never, 1, new AbortController().signal)).rejects.toBeInstanceOf(OcrTimeoutError);
  });
});

describe("applyReceipt with typed fields", () => {
  const typed: PaymentFields = { destination: "d", app: "Maya", appOther: "", amount: "12.00", reference: "MINE123456", date: "2026-10-01T10:00", notes: "" };

  it("never overwrites them, and offers what the receipt says instead", () => {
    const { fields, detected, offers } = applyReceipt(typed, parseReceipt(GCASH), ["GCash", "Maya"], new Set(["reference", "amount"]));
    expect(fields).toMatchObject({ amount: "12.00", reference: "MINE123456", date: "2026-10-10T16:25", app: "GCash" });
    expect(detected.sort()).toEqual(["app", "date"]);
    expect(offers).toEqual({ amount: "75.50", reference: "7034512840193" });
  });
});

describe("readings that must not be filled", () => {
  it("asks when any one pass disagrees, even if another agrees", () => {
    expect(settleReference(read("BP120261010483920"), [read("BPI120261010483920"), read("BP120261010483920")], false).confidence).toBe("low");
    expect(settleReference(read(null), [read("AB12345678"), read("AB12345679")], false).confidence).toBe("low");
  });

  it("never takes a reference that stops at a hyphen", () => {
    expect(parseReceipt("Maya\nReference ID 8c1f-44ab-92de-").reference.value).toBeNull();
  });
});

describe("flattenRows", () => {
  const pixels = (...grays: number[]) => new Uint8ClampedArray(grays.flatMap((g) => [g, g, g, 255]));
  const grays = (data: Uint8ClampedArray) => data.filter((_, i) => i % 4 === 0);

  it("turns light text on a dark or coloured row into dark text on white, and keeps a light row that way", () => {
    for (const [background, ink] of [[18, 242], [130, 255], [255, 30]]) {
      const data = pixels(background, ink, background);
      flattenRows(data, 3);
      const [ground, text] = grays(data);
      expect(ground).toBe(255);
      expect(text).toBeLessThan(60);
    }
  });
});
