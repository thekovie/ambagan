/** Browser-only, apart from `settleReference`. Reads a receipt once, then looks again at the reference if unsure. */
import { normalizeReference } from "@/lib/reference";
import { bounded, openReader, PASS_MS, type OcrProgress, type Reader } from "./engine";
import { decodeImage, MAX_SIDE, renderImage, type Band } from "./image";
import { findReference, isReferenceLabel, linesOf, parseReceipt, referenceInRow, REFERENCE_NOT_READ, type Field, type ParsedReceipt, type Provider } from "./parse";
import { PROVIDERS } from "./providers";

export { REFERENCE_NOT_READ };

export interface ReceiptScan extends ParsedReceipt {
  /** Middle of the reference's row as a fraction of the image height, when its label was found. */
  row: number | null;
}

const SHAKY_LINE = 60;

/** One value from several looks. High needs the provider's known format, or two passes that agree. */
export function settleReference(first: Field<string>, later: Field<string>[], knownFormat: boolean, lineConfidence = 100): Field<string> {
  const again = later.filter((field): field is Field<string> & { value: string } => field.value !== null);
  const same = (a: string, b: string) => normalizeReference(a) === normalizeReference(b);
  if (first.value === null) {
    const best = again.find((a) => a.confidence === "high") ?? again[0];
    if (!best) return first;
    if (best.confidence === "low") return best;
    if (knownFormat && best.confidence === "high") return best;
    if (again.some((a) => !same(a.value, best.value))) return { value: best.value, confidence: "low" };
    return { value: best.value, confidence: again.length > 1 ? best.confidence : "medium" };
  }
  if (first.confidence === "low") return first;
  if (knownFormat) {
    if (first.confidence === "high") return first;
    const onFormat = again.find((a) => a.confidence === "high");
    if (onFormat) return onFormat;
  }
  // One look that differs is enough to ask: two that agree can share the same misread.
  if (again.some((a) => !same(a.value, first.value!))) return { value: first.value, confidence: "low" };
  if (again.length > 0) return first;
  return { value: first.value, confidence: lineConfidence < SHAKY_LINE ? "low" : "medium" };
}

const unrecognised = (field: Field<string>, provider: Provider): Field<string> =>
  provider === "UNKNOWN" && field.value ? { value: field.value, confidence: "low" } : field;

const rule = (provider: Provider) => PROVIDERS.find((p) => p.code === provider) ?? null;

/** Looks at the reference again: around its label from the original pixels, or across the whole page if it has none. */
async function lookAgain(bitmap: ImageBitmap, reader: Reader, signal: AbortSignal, page: Blob, label: Band | null, parsed: ParsedReceipt) {
  const provider = rule(parsed.provider);
  if (!label) return [unrecognised(findReference(linesOf((await reader.read(page, "sparse")).text), provider), parsed.provider)];
  const row = label.bottom - label.top;
  const looks = [
    { mode: "line" as const, band: { top: label.top - row * 0.4, bottom: label.bottom + row * 0.4 } },
    // Taller: the value may sit under its label, or wrap.
    { mode: "block" as const, band: { top: label.top - row * 0.6, bottom: label.bottom + row * 3 } },
  ];
  const found: Field<string>[] = [];
  for (const { mode, band } of looks) {
    const crop = await bounded(renderImage(bitmap, MAX_SIDE, { band }), PASS_MS, signal);
    found.push(unrecognised(referenceInRow(linesOf((await reader.read(crop.blob, mode)).text), provider), parsed.provider));
  }
  return found;
}

export async function withImage<T>(file: File, signal: AbortSignal, work: (bitmap: ImageBitmap) => Promise<T>): Promise<T> {
  const decoding = decodeImage(file);
  try {
    const bitmap = await bounded(decoding, PASS_MS, signal);
    try {
      return await work(bitmap);
    } finally {
      bitmap.close();
    }
  } catch (error) {
    // A decode that finishes after we gave up still has to be released.
    void decoding.then((late) => late.close()).catch(() => undefined);
    throw error;
  }
}

export function scanReceipt(file: File, signal: AbortSignal, onProgress: (progress: OcrProgress) => void): Promise<ReceiptScan> {
  return withImage(file, signal, async (bitmap) => {
    const page = await bounded(renderImage(bitmap, MAX_SIDE, { flatten: true }), PASS_MS, signal);
    const reader = await openReader(signal, onProgress);
    try {
      const first = await reader.read(page.blob);
      const parsed = parseReceipt(first.text);
      const line = first.lines.find((l) => isReferenceLabel(l.text));
      const label = line ? { top: line.top / page.height, bottom: line.bottom / page.height } : null;
      const knownFormat = rule(parsed.provider)?.referenceDigits !== undefined;
      const sure = knownFormat && parsed.reference.confidence === "high";
      const later = sure ? [] : await lookAgain(bitmap, reader, signal, page.blob, label, parsed);
      const reference = settleReference(parsed.reference, later, knownFormat, line?.confidence);
      const warnings = reference.value ? parsed.warnings.filter((w) => w !== REFERENCE_NOT_READ) : parsed.warnings;
      return { ...parsed, reference, warnings, row: label ? (label.top + label.bottom) / 2 : null };
    } finally {
      reader.close();
    }
  });
}

/** "Read this row": the band the member picked, read once. */
export function scanRow(file: File, band: Band, provider: Provider, signal: AbortSignal, onProgress: (progress: OcrProgress) => void): Promise<Field<string>> {
  return withImage(file, signal, async (bitmap) => {
    const crop = await bounded(renderImage(bitmap, MAX_SIDE, { band }), PASS_MS, signal);
    const reader = await openReader(signal, onProgress);
    try {
      const field = referenceInRow(linesOf((await reader.read(crop.blob, "block")).text), rule(provider));
      // One reading of a hand-picked row: never more than "check this" without a known format.
      const checked = field.confidence === "high" && rule(provider)?.referenceDigits === undefined ? { ...field, confidence: "medium" as const } : field;
      return unrecognised(checked, provider);
    } finally {
      reader.close();
    }
  });
}
