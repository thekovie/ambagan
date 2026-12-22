/** Browser-only. The image never leaves memory: it is decoded, optionally shrunk, and handed to OCR. */

export const MAX_SIDE = 2200;
/** A long, narrow shop receipt needs more pixels than a phone screenshot to keep small print readable. */
export const BILL_MAX_SIDE = 3200;

export class UnreadableImageError extends Error {
  constructor() {
    super("The image could not be opened");
    this.name = "UnreadableImageError";
  }
}

export async function decodeImage(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    // Corrupt files, or a type the browser can't decode despite the file extension.
    throw new UnreadableImageError();
  }
}

/** A horizontal slice of the picture, as fractions of its height. */
export interface Band {
  top: number;
  bottom: number;
}

/**
 * Makes every row dark-on-white relative to its own background, so light text on a coloured header or a dark theme is
 * read like the rest of the page (docs/ocr.md has the measurements).
 */
export function flattenRows(data: Uint8ClampedArray, width: number): void {
  const row = new Float32Array(width);
  for (let start = 0; start < data.length; start += width * 4) {
    for (let x = 0; x < width; x++) {
      const i = start + x * 4;
      row[x] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const background = Float32Array.from(row).sort()[width >> 1];
    for (let x = 0; x < width; x++) {
      const i = start + x * 4;
      data[i] = data[i + 1] = data[i + 2] = 255 - Math.abs(row[x] - background) * 2;
    }
  }
}

export interface Rendered {
  blob: Blob;
  height: number;
}

/**
 * Draws the picture (or one band of it, from the original pixels) for recognition, scaling a very large one down so it
 * stays quick on a phone. Redrawing also drops any metadata (such as location) the original carried.
 */
export async function renderImage(bitmap: ImageBitmap, maxSide: number, { band, flatten }: { band?: Band; flatten?: boolean } = {}): Promise<Rendered> {
  const top = band ? Math.max(0, Math.floor(bitmap.height * band.top)) : 0;
  const bottom = band ? Math.min(bitmap.height, Math.ceil(bitmap.height * band.bottom)) : bitmap.height;
  const sourceHeight = Math.max(1, bottom - top);
  // A cut-out row is small, so it is enlarged; the white margin keeps glyphs off its edges.
  const grow = band ? Math.min(3, Math.max(1, 1600 / bitmap.width)) : 1;
  const margin = band ? 10 : 0;
  const scale = Math.min(grow, maxSide / Math.max(bitmap.width, sourceHeight));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width + margin * 2;
  canvas.height = height + margin * 2;
  const context = canvas.getContext("2d");
  if (!context) throw new UnreadableImageError();
  if (band) {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(bitmap, 0, top, bitmap.width, sourceHeight, margin, margin, width, height);
  if (flatten) {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    flattenRows(pixels.data, canvas.width);
    context.putImageData(pixels, 0, 0);
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((result) => (result ? resolve(result) : reject(new UnreadableImageError())), "image/png"),
  );
  return { blob, height: canvas.height };
}
