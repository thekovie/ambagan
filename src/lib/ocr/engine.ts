/**
 * Browser-only OCR using Tesseract.js. Everything is same-origin: the worker, the WebAssembly core
 * and the language data are served from /ocr (copied there by scripts/copy-ocr-assets.mjs), so
 * nothing is fetched from a CDN and no image or text is ever sent to a server.
 */

export interface OcrProgress {
  label: string;
  /** 0 to 1 within the current stage. */
  fraction: number;
}

const STAGE_LABELS: Record<string, string> = {
  "loading tesseract core": "Preparing the reader…",
  "initializing tesseract": "Preparing the reader…",
  "loading language traineddata": "Loading language data…",
  "initializing api": "Starting…",
  "recognizing text": "Reading your receipt…",
};

/** The first scan downloads about 7 MB before it can start. */
const LOAD_MS = 90_000;
export const PASS_MS = 45_000;

export class OcrCancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "OcrCancelledError";
  }
}

export class OcrTimeoutError extends Error {
  constructor() {
    super("Timed out");
    this.name = "OcrTimeoutError";
  }
}

/** tesseract.js never settles a job whose worker was terminated, so no wait on it may stand alone. */
export function bounded<T>(work: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const settle = (done: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      done();
    };
    const onAbort = () => settle(() => reject(new OcrCancelledError()));
    const timer = setTimeout(() => settle(() => reject(new OcrTimeoutError())), ms);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    work.then(
      (value) => settle(() => resolve(value)),
      (error) => settle(() => reject(error)),
    );
  });
}

export interface OcrLine {
  text: string;
  /** 0 to 100, as Tesseract reports it. */
  confidence: number;
  /** Pixels of the image that was read. */
  top: number;
  bottom: number;
}

export interface Reading {
  text: string;
  lines: OcrLine[];
}

/**
 * "layout" reads the page as one block and keeps the spacing between columns, so a price stays on its item's line.
 * "line", "block" and "sparse" are second looks at a receipt.
 */
export type ReadMode = "page" | "layout" | "line" | "block" | "sparse";

export interface Reader {
  read(image: Blob, mode?: ReadMode): Promise<Reading>;
  close(): void;
}

interface Word {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

const ICON_HEIGHT = 1.3;
const ICON_GAP = 0.3;

/** A copy or info icon reads as "ID" or "(1)". Only its size and spacing tell it from the end of the reference. */
function isIcon(word: Word, before: Word | undefined): boolean {
  if (!before || word.text.length > 3 || before.text.length < 4 || !/\d/.test(before.text)) return false;
  const height = before.bbox.y1 - before.bbox.y0;
  return word.bbox.y1 - word.bbox.y0 > height * ICON_HEIGHT && word.bbox.x0 - before.bbox.x1 > height * ICON_GAP;
}

export const lineText = (words: Word[]): string =>
  words
    .filter((word, i) => !isIcon(word, words[i - 1]))
    .map((word) => word.text)
    .join(" ");

/** One worker for one scan. The caller parses the text and then drops it: raw text is never stored or logged. */
export async function openReader(signal: AbortSignal, onProgress: (progress: OcrProgress) => void): Promise<Reader> {
  const { createWorker, PSM } = await bounded(import("tesseract.js"), LOAD_MS, signal);
  let closed = false;
  const creating = createWorker("eng", 1, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr/core",
    langPath: "/ocr/lang",
    // Failures reject the pending call; the default handler would also throw from the message event.
    errorHandler: () => undefined,
    logger: (message) => {
      if (!closed && !signal.aborted) onProgress({ label: STAGE_LABELS[message.status] ?? "Working…", fraction: message.progress });
    },
  });
  let worker: Awaited<typeof creating>;
  try {
    worker = await bounded(creating, LOAD_MS, signal);
  } catch (error) {
    closed = true;
    // There is no handle to stop a worker that is still loading: terminate it as soon as there is one.
    void creating.then((late) => late.terminate()).catch(() => undefined);
    throw error;
  }

  const modes: Record<Exclude<ReadMode, "page">, Parameters<typeof worker.setParameters>[0]> = {
    layout: { tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: "1" },
    line: { tessedit_pageseg_mode: PSM.SINGLE_LINE },
    block: { tessedit_pageseg_mode: PSM.SINGLE_BLOCK },
    sparse: { tessedit_pageseg_mode: PSM.SPARSE_TEXT },
  };

  return {
    async read(image, mode = "page") {
      if (mode !== "page") await bounded(worker.setParameters(modes[mode]), PASS_MS, signal);
      const { data } = await bounded(worker.recognize(image, {}, { text: true, blocks: true }), PASS_MS, signal);
      const printed = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
      const lines = printed.map((line) => ({ text: line.text.trim(), confidence: line.confidence, top: line.bbox.y0, bottom: line.bbox.y1 }));
      // The bill scanner's "layout" text depends on its column spacing, so it is left as read.
      const withIcons = mode === "layout" ? [] : printed.filter((line) => line.words.some((word, i) => isIcon(word, line.words[i - 1])));
      const text = withIcons.reduce((all, line) => all.replace(line.text.trim(), () => lineText(line.words)), data.text);
      return { text, lines };
    },
    close() {
      closed = true;
      void worker.terminate().catch(() => undefined);
    },
  };
}
