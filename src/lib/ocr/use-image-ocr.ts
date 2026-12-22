"use client";

import { useEffect, useRef, useState } from "react";
import { OcrCancelledError, OcrTimeoutError, type OcrProgress } from "./engine";
import { RECEIPT_FILE_MESSAGES, validateReceiptFile } from "./file";
import { UnreadableImageError } from "./image";

export type OcrPhase<T> =
  | { kind: "idle" }
  | { kind: "working"; label: string; fraction: number }
  | { kind: "done"; result: T }
  | { kind: "error"; message: string };

interface UseImageOcrOptions<T> {
  /** Reads and parses the image, stopping when the signal aborts. Raw text must not leave it. */
  read: (file: File, signal: AbortSignal, onProgress: (progress: OcrProgress) => void) => Promise<T>;
  /** Receives the parsed result; the form decides what to fill. */
  onResult: (result: T) => void;
  /** What to say when the receipt could not be read. */
  failureMessage: string;
}

/**
 * The shared "pick an image, read it on this device, parse it" flow behind the payment and bill scanners. The image
 * is never uploaded or stored, and errors are deliberately not logged because they could carry receipt text.
 * Leaving the page mid-scan stops the worker.
 */
export function useImageOcr<T>({ read, onResult, failureMessage }: UseImageOcrOptions<T>) {
  const [phase, setPhase] = useState<OcrPhase<T>>({ kind: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  async function scan(file: File) {
    const check = validateReceiptFile(file);
    if (!check.ok) {
      setPhase({ kind: "error", message: RECEIPT_FILE_MESSAGES[check.error] });
      return;
    }

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase({ kind: "working", label: "Opening the image…", fraction: 0 });
    try {
      const result = await read(file, controller.signal, ({ label, fraction }) => setPhase({ kind: "working", label, fraction }));
      if (controller.signal.aborted) throw new OcrCancelledError();
      onResult(result);
      setPhase({ kind: "done", result });
    } catch (error) {
      if (error instanceof OcrCancelledError) {
        setPhase({ kind: "idle" });
      } else if (error instanceof UnreadableImageError) {
        setPhase({ kind: "error", message: "We couldn't open that image. Try a screenshot or a clear photo of the receipt instead." });
      } else if (error instanceof OcrTimeoutError) {
        setPhase({ kind: "error", message: `Reading took too long. ${failureMessage}` });
      } else {
        setPhase({ kind: "error", message: failureMessage });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      // Lets the same file be chosen again.
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return { phase, scan, inputRef, cancel: () => controllerRef.current?.abort() };
}
