# Receipt scanning (browser OCR)

Optional helper on the payment form (`/pay/[statementId]`). The member picks a receipt screenshot; the browser reads it and pre-fills the form; the member checks and submits. **Nothing is uploaded, stored or logged.**

## What leaves the device

Only the fields the member confirms and submits (destination, sending app, amount, reference, date/time, note). The screenshot, the decoded pixels and the raw OCR text stay in browser memory and are discarded: the text is parsed immediately and never put in state, a request or a log. Errors are not logged either, since they could carry receipt text. The server stores no image and has no endpoint that accepts one.

## Pipeline

1. `validateReceiptFile` (`src/lib/ocr/file.ts`): PNG, JPEG or WebP, 1 byte to 10 MB.
2. `decodeImage` (`image.ts`): `createImageBitmap` (a corrupt or undecodable file raises a friendly error). Each pass redraws the pixels it needs to a canvas, which also drops metadata such as location.
3. `openReader` (`engine.ts`): Tesseract.js v7, English, LSTM-only. One worker per scan, always terminated. Every wait is raced against cancel and a time limit (90 s to load, 45 s per pass), because `terminate()` never settles a job that is already running.
4. `scanReceipt` (`scan-receipt.ts`): at most three passes. First the whole page, with each row flattened against its own background (`flattenRows`), so white text on a coloured header or a dark theme is read. If the reference is missing or unsure, the area around its label is cropped from the original image, enlarged and read twice (as one line, then as a block); with no label found, one sparse-text pass runs instead.
5. `parseReceipt` (`parse.ts`): turns text into candidate fields with per-field confidence (see below). `settleReference` compares the passes: a reference is filled when it matches a known format or two passes agree; if passes disagree and no format settles it, it is only offered.
6. `applyReceipt` (`apply.ts`): fills only **high or medium** confidence fields; never the destination account, the note, or anything the member typed. A confident value that differs from what the member typed is shown as "Receipt says …" with a "Use this" button. Scanning another receipt first clears what the last one filled. Each filled field shows "Read from your receipt. Please check it." until the member edits it.

If the reference is not certain, **Fix the reference** shows the screenshot with a movable band (tap, or the "Row position" slider) and reads only that row. The image stays in memory and its object URL is revoked when another one is picked or the page is left.

Nothing is ever approved by OCR: the result only pre-fills a form, and every submission still goes to administrator verification.

## Self-hosted assets (no CDN)

`scripts/copy-ocr-assets.mjs` (run automatically by `predev` and `prebuild`) copies into `public/ocr/` (gitignored):

| File | Size | Purpose |
|---|---|---|
| `worker.min.js` | 0.1 MB | Tesseract worker |
| `core/tesseract-core-{lstm,simd-lstm,relaxedsimd-lstm}.wasm.js` | 3.9 MB each | WebAssembly core; the worker loads only the fastest build the browser supports |
| `lang/eng.traineddata.gz` | 2.9 MB | English language data (`@tesseract.js-data/eng`, `4.0.0_best_int`) |

First scan downloads about 7 MB from our own origin (cached by the browser; served with `Cache-Control: public, max-age=2592000`). No request goes to jsdelivr, unpkg or any third party; all three paths are set explicitly in `engine.ts`.

Deployment notes: serve `/ocr/*` as static files; the Content-Security-Policy that ships already allows exactly what the scanner needs (`worker-src 'self' blob:` and `'wasm-unsafe-eval'` in `script-src`, see `src/lib/csp.ts`); the Docker image must run `pnpm build` (which copies the assets) or copy `public/ocr`.

## Parser behaviour (`parse.ts`)

- **Providers** (`providers.ts`, one table): GCash, Maya, MariBank/SeaBank, GoTyme, BPI, BDO, UnionBank, RCBC, Metrobank, Landbank, recognised by name. A line naming the destination ("Transfer to …", "Send to") is ignored. The recognised app is the *sending app*; the member chooses the *destination* separately.
- **Amount:** what was sent. A printed total that includes a fee is never used when the sent amount is printed; with only a total (or amount deducted) and a fee, the fee is subtracted at "medium". Balances are ignored; several competing amounts give **no amount** and a warning. Numbers in the sender's own message or note, and discount, cashback or voucher amounts, are never taken as the payment, whether the figure is beside its label or on the line below. If nothing else is readable, the amount stays as it was. An empty "Remarks" or "Notes" label doesn't hide the fee, amount or total printed under it.
- **Reference:** by label ("Ref No.", "Reference ID/Number", "Confirmation Number", "Transaction ID", "Trace No.", "InstaPay/PESONet reference"), on the same line or the next, including an ID wrapped after a hyphen. It is never truncated: over 64 characters is left empty with a warning.
- **Look-alike characters** (`O`/`0`, `l`/`1`) are corrected only when the result is a complete GCash number: 13 digits, printed 4-3-6. [TechPilipinas](https://techpilipinas.com/gcash-reference-number/) says GCash references are digits; the 13 comes from third-party guides, and we found no GCash page that states it. A GCash reference of any other length is taken as printed and only offered. Everything else is taken character for character.
- **Possibly cut short:** when a reference stops at something that may belong to it (a capitals-only group, a lone digit, a code on the next line), it is offered, not filled. A copy or info icon beside the reference is recognised by its size (over 1.3 times the height of the text, and standing apart) and ignored; a character as tall as the reference still counts.
- **Failed or pending** receipts still fill the form, with that warning first.
- **Date:** month-first, day-first, ISO and unambiguous numeric formats, 12- or 24-hour, read as Manila time; impossible dates and ambiguous orders (10/11/2026) are refused.
- **Unrecognised receipts** are capped at "low": nothing is filled, and only a labelled reference is offered. (This is the payment parser; shop and restaurant receipts have their own, below.)

## Measurements

`pnpm ocr:bench` drives the real payment form in Chromium over 31 receipts **drawn on a canvas** (`e2e/ocr-bench/images.ts`), 3 of them unrelated images. **These are not real receipts. Accuracy on real GCash, Maya, MariBank or bank screenshots is unmeasured**, and these figures must not be quoted as such.

Before (the previous reader):

| Field | Exact match | Wrong value filled | Nothing filled |
| --- | --- | --- | --- |
| reference | 9 of 28 | 0 | 19 |
| amount | 13 of 28 | 3 | 12 |
| date | 15 of 28 | 0 | 13 |
| app | 9 of 28 | 7 | 12 |

Failed or pending receipts warned about: 0 of 3. Time per scan, one at a time (5 images): median 0.8 s, slowest 0.9 s.

After:

| Field | Exact match | Wrong value filled | Nothing filled |
| --- | --- | --- | --- |
| reference | 22 of 28 | 0 | 6 |
| amount | 28 of 28 | 0 | 0 |
| date | 27 of 28 | 0 | 1 |
| app | 28 of 28 | 0 | 0 |

Failed or pending receipts warned about: 3 of 3. Time per scan, one at a time (5 images): median 0.8 s, slowest 0.9 s (a busier run of the same code read 1.4 s and 1.5 s).

Still missed: BPI references (the capital `I` next to digits is misread, so they are only offered), one BDO reference in a JPEG (`I` read as `1`, offered), and the cropped GCash image, which has no reference or date rows to read.

Image preprocessing, each measured on the new parser. Exact matches as reference / amount / date / app; with none applied: 11 / 13 / 12 / 13.

| Step | Result | Kept |
| --- | --- | --- |
| Flatten each row against its background (first pass) | 22 / 28 / 27 / 28 | yes |
| Invert dark rows | 8 / 11 / 10 / 11, one wrong reference | no |
| Grayscale | 10 / 13 / 12 / 13, one wrong reference | no |
| Contrast stretch | 10 / 12 / 11 / 12, one wrong reference | no |
| Upscale small images | 11 / 13 / 12 / 13; with flattening 22 / 28 / 27 / 28 and two wrong references | no |
| Adaptive threshold | 12 / 15 / 13 / 17, one wrong reference | no |
| Denoise | 8 / 13 / 9 / 12, one wrong reference | no |

Flattening is not applied to the reference crops (it cost a character in the BPI reference) or to bill scanning. Deskew was not tried: the rotated sample already reads.

## Bill scanning (`parse-bill.ts`)
The "By items" builder has an optional **Scan a receipt** step for shop and restaurant receipts. It uses the same in-browser engine and the same guarantees: the photo is read on the device only, the raw text is parsed immediately and dropped, errors are not logged, and the server has no endpoint that takes an image. Differences: the engine reads the page as one block and keeps column spacing (`read(…, "layout")`), and the image may be larger (3200 px on the long side) because small print on a long receipt needs the pixels.
- **What it reads:** lines ending in a price are items (a leading quantity becomes "×N"; a `2 @ 150.00  300.00` line takes the line total and the name from the line above); service charge, tip, delivery, discount and tax lines become extras; the printed total goes into "Total on the receipt". Payment lines (cash, change, card) and VAT breakdown lines are ignored. Prices need centavos (`600.00`): a bare `600` is not read, because it cannot be told from a table number.
- **Tax is never charged twice.** Philippine receipts usually print VAT as already inside the prices. The extras are kept only when the numbers prove it: items alone equal the total (VAT included, no extras added), items plus all extras equal it, or items plus everything except tax equal it. Anything else adds no extras, still fills the total, and the screen says the items and the total disagree so the admin looks for a missing line.
- **The admin always decides who shared what.** Scanned items start with nobody chosen, and nothing is saved until the admin has checked the form and chosen people.
- Accuracy depends on the photo (flat, well lit, in focus). It is unmeasured on real receipts: the repo has no real receipts, only synthetic text and a drawn receipt in the end-to-end test.

## Testing

- `tests/ocr-parsers.test.ts`, `tests/ocr-reading.test.ts`, `tests/ocr-apply.test.ts` and `tests/ocr-settle.test.ts` run against **synthetic** fixtures.
- The end-to-end test scans a drawn GCash receipt: cancel, a typed value surviving the scan, "Use this", and no request leaving the page.
- `pnpm ocr:bench` for the measurements above.

## Known limitations

- **Real-receipt accuracy is unmeasured.** The fixtures only mimic each app's shape. Please test with redacted real receipts from GCash, Maya and MariBank; the parsers and preprocessing will likely need tuning, which is why every filled field is flagged for checking and manual entry always works.
- English only, and screenshots read best: photos of screens may OCR poorly.
- Very old browsers without `createImageBitmap` or WebAssembly will show the "couldn't read" message and fall back to manual entry.
