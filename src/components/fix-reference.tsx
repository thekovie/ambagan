"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Field, Provider } from "@/lib/ocr/parse";
import { scanRow } from "@/lib/ocr/scan-receipt";
import { useImageOcr } from "@/lib/ocr/use-image-ocr";

interface FixReferenceProps {
  file: File;
  provider: Provider;
  /** Where the reference's label was found, as a fraction of the height. */
  row: number | null;
  defaultOpen: boolean;
  onReference: (reference: Field<string>) => void;
}

/** Shows the screenshot, lets the person mark the row with the number, and reads just that row. */
export function FixReference({ file, provider, row, defaultOpen, onReference }: FixReferenceProps) {
  const sliderId = useId();
  const readRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [url, setUrl] = useState("");
  const [position, setPosition] = useState(Math.round((row ?? 0.5) * 100));
  const [readAt, setReadAt] = useState<number | null>(null);
  // Band height as a fraction of the image: about one row of a phone screenshot, whatever its length.
  const [size, setSize] = useState(0.1);
  useEffect(() => {
    const created = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL must be made and revoked with the effect
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);

  const top = Math.min(1 - size, Math.max(0, position / 100 - size / 2));
  const { phase, scan, cancel } = useImageOcr<Field<string>>({
    read: (image, signal, onProgress) => scanRow(image, { top, bottom: top + size }, provider, signal, onProgress),
    onResult: onReference,
    failureMessage: "We couldn't read that row. Type the number in instead.",
  });
  const working = phase.kind === "working";
  const move = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPosition(Math.round(((event.clientY - box.top) / box.height) * 100));
  };

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Fix the reference</summary>
      <div className="mt-2 flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">Tap the row with the number, or use the slider.</p>
        {url ? (
          // The slider is the keyboard and screen reader way to move the band; tapping is the same move by pointer.
          <div className="relative w-full max-w-sm cursor-pointer touch-manipulation overflow-hidden rounded-lg border-2 border-input" onClick={move}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, never fetched */}
            <img
              src={url}
              alt="Your receipt screenshot"
              className="block w-full select-none"
              onLoad={(event) => setSize(Math.min(0.3, (0.16 * event.currentTarget.naturalWidth) / event.currentTarget.naturalHeight))}
            />
            <div
              aria-hidden="true"
              data-testid="reference-band"
              className="absolute inset-x-0 border-y-2 border-candy bg-candy/20"
              style={{ top: `${top * 100}%`, height: `${size * 100}%` }}
            />
          </div>
        ) : null}
        <label htmlFor={sliderId} className="text-sm font-semibold">
          Row position
        </label>
        <input
          id={sliderId}
          type="range"
          min={0}
          max={100}
          value={position}
          aria-valuetext={`${position}% from the top`}
          onChange={(event) => setPosition(Number(event.target.value))}
          className="h-11 w-full max-w-sm accent-candy dark:accent-ring"
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button ref={readRef} type="button" variant="outline" disabled={working} focusableWhenDisabled className="data-disabled:pointer-events-none data-disabled:opacity-50" onClick={() => {
              setReadAt(position);
              void scan(file);
            }}
          >
            Read this row
          </Button>
          {working ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                readRef.current?.focus({ preventScroll: true });
                cancel();
              }}
            >
              Cancel
            </Button>
          ) : null}
        </div>
        {/* Announces the outcome only: progress ticks would repeat over and over. */}
        <p role="status" aria-live="polite" className="text-sm font-semibold empty:hidden">
          {working ? "Reading that row…" : null}
          {phase.kind === "done" && readAt === position ? (phase.result.value ? `Read ${phase.result.value}.` : "We couldn't find a number in that row. Move the band and try again, or type it in.") : null}
          {phase.kind === "error" && readAt === position ? phase.message : null}
        </p>
      </div>
    </details>
  );
}
