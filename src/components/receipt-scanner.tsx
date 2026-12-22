"use client";

import { ScanLine, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { FixReference } from "@/components/fix-reference";
import { Button } from "@/components/ui/button";
import type { DetectedField } from "@/lib/ocr/apply";
import { TRANSFER_NOT_DONE, type Field, type ParsedReceipt } from "@/lib/ocr/parse";
import { REFERENCE_NOT_READ, scanReceipt, type ReceiptScan } from "@/lib/ocr/scan-receipt";
import { useImageOcr } from "@/lib/ocr/use-image-ocr";

const FIELD_NAMES: Record<DetectedField, string> = {
  amount: "amount",
  reference: "reference number",
  date: "date and time",
  app: "paying app",
};

interface ReceiptScannerProps {
  /** Receives the parsed receipt, or one holding only the reference from a hand-picked row. Raw OCR text never gets here. */
  onDetected: (parsed: ParsedReceipt, row: boolean) => void;
  /** The fields the form filled from the latest receipt. */
  filled: DetectedField[];
  /** A reference read but not filled, offered here until the person takes it. */
  offeredReference: string | null;
  onUseReference: () => void;
}

/**
 * Optional helper: reads a receipt screenshot entirely in the browser and pre-fills the form for the
 * member to check. The image is never uploaded or stored, and the raw text is discarded right after parsing.
 */
export function ReceiptScanner({ onDetected, filled, offeredReference, onUseReference }: ReceiptScannerProps) {
  const [file, setFile] = useState<File | null>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const { phase, scan, inputRef, cancel } = useImageOcr<ReceiptScan>({
    read: scanReceipt,
    onResult: (result) => onDetected(result, false),
    failureMessage: "We couldn't read that receipt. You can fill in the details by hand below.",
  });
  const done = phase.kind === "done" ? phase.result : null;
  const warnings = (done?.warnings ?? []).filter((w) => w !== TRANSFER_NOT_DONE && !(filled.includes("reference") && w === REFERENCE_NOT_READ));
  const found = done !== null && (done.reference.value !== null || [done.amountMinor, done.transactionDate].some((f) => f.confidence === "high" || f.confidence === "medium"));
  // "Read this row" only brings a reference; the rest of the scan stays as it was.
  const onRow = (reference: Field<string>) => {
    if (!done || !reference.value) return;
    const none = { value: null, confidence: "none" as const };
    onDetected({ ...done, reference, amountMinor: none, transactionDate: none, sendingApp: null }, true);
  };

  const working = phase.kind === "working";

  return (
    <section aria-labelledby="scan-heading" className="flex flex-col gap-3 rounded-xl border-2 border-dashed border-input p-5">
      <h3 id="scan-heading" className="font-display text-2xl">
        Scan your receipt <span className="text-muted-foreground">(optional)</span>
      </h3>
      <p className="text-sm text-muted-foreground">
        Pick the screenshot from your wallet or bank app and we&apos;ll fill in what we can read. It&apos;s read on this
        device only: the image is never uploaded or saved.
      </p>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          setFile(file);
          void scan(file);
        }}
      />

      <div className="flex flex-wrap items-center gap-3">
        <Button ref={chooseRef} type="button" variant="outline" disabled={working} focusableWhenDisabled className="data-disabled:pointer-events-none data-disabled:opacity-50" onClick={() => inputRef.current?.click()}>
          <ScanLine data-icon="inline-start" /> {phase.kind === "done" ? "Scan another" : "Choose screenshot"}
        </Button>
        {working ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              chooseRef.current?.focus({ preventScroll: true });
              cancel();
            }}
          >
            Cancel
          </Button>
        ) : null}
      </div>

      {phase.kind === "working" ? (
        <div className="flex flex-col gap-2">
          <progress
            max={1}
            value={phase.fraction}
            aria-label={phase.label}
            className="h-2 w-full overflow-hidden rounded-full accent-candy"
          />
          <p className="text-sm font-semibold">{phase.label}</p>
        </div>
      ) : null}

      {/* Always mounted so the result is announced when it appears. */}
      <div role="status" aria-live="polite" className="text-sm empty:hidden">
        {done ? (
          <>
            {done.warnings.includes(TRANSFER_NOT_DONE) ? (
              <p className="mb-2 flex items-start gap-2 font-semibold">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {TRANSFER_NOT_DONE}
              </p>
            ) : null}
            <p className="font-semibold">
              {filled.length > 0
                ? `Filled in: ${filled.map((f) => FIELD_NAMES[f]).join(", ")}. Please check each one against your receipt.`
                : found
                  ? "We didn't change your form. See what we read below."
                  : "We couldn't read any details from that image. Please fill them in below."}
            </p>
            {filled.includes("reference") && done.reference.confidence === "medium" ? (
              <p className="mt-1 font-semibold">We&apos;re not certain of the reference number: compare it digit by digit.</p>
            ) : null}
            {warnings.length > 0 ? (
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
      {done && offeredReference ? (
        <div className="flex flex-col items-start gap-2">
          <p id="offered-reference" className="text-sm font-semibold">
            Is this the reference?
          </p>
          <Button type="button" variant="outline" aria-describedby="offered-reference" className="h-auto min-h-11 max-w-full whitespace-normal break-all" onClick={onUseReference}>
            {offeredReference}
          </Button>
        </div>
      ) : null}
      {done && file && done.reference.confidence !== "high" ? (
        <FixReference file={file} provider={done.provider} row={done.row} defaultOpen={done.reference.value === null && done.provider !== "UNKNOWN"} onReference={onRow} />
      ) : null}
      {phase.kind === "error" ? (
        <p role="alert" className="text-sm font-semibold text-destructive">
          {phase.message}
        </p>
      ) : null}
    </section>
  );
}
