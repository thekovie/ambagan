# Ambagan enhancements

Source: `enhancement-brief.md`, kept on the owner's machine and not in this public repo because its examples name real people. Section numbers (§) below refer to it. One slice per session, one PR per slice.

## Roadmap

| Slice | Brief sections | What ships | Schema change |
|---|---|---|---|
| **1** | §3, §5 (Phase 1) | Correct collected amounts; receipt reader reads references and amounts reliably, with measured results | none |
| 2 | §4, §7.1–7.3, §11.4 | Mark as paid, manual recording, partial payments, waivers, overpayments, reversal, link to one pending payment | yes: payments table rebuild (see note) |
| 3 | §12.3, §13, §14 | Reminders, last reminded, message variants, native share, acknowledgment, payment form UX and wording | small |
| 4 | §6, §10.2 | Import from Salo, ChatGPT, Markdown, CSV, JSON and plain text; name matching; aliases | aliases |
| 5 | §9.1, §9.4–9.6 | Draft recovery, duplicate ambag, participant groups, due-date shortcuts | groups |
| 6 | §9.2, §9.3 | Targeted charges and discounts, item editor (quantity, unit price, duplicate, undo) | none expected |
| 7 | §10.1, §10.3–10.4, §11.1–11.3, §11.5 | Member ledger, search and filters, history paging, guest merge, activity history | none expected |
| 8 | §12.1–12.2, §12.4 | CSV export, itemized print, collection summaries | none |
| 9 | §7.4, §8 | Combined payments, post-payment rebalancing, refunds and credits | yes |
| 10 | §15, §16 | Axe tests, form accessibility sweep, offline page, connection resilience | none |
| 11 | §6.9 (optional) | Salo integration, optional AI parsing. Needs separate approval | - |

§2 (no redesign), §17 (security) and §19 (tests) apply to every slice.

**Why partial payments move from Phase 5 to slice 2.** Mark as paid must "offer the appropriate partial payment, overpayment, or waiver workflow" (§4.4), so it can't be built correctly without them. `payment` also has to be rebuilt once for §4.3 (`destination_method_id`, `sending_app`, `transaction_ref` and `transaction_date` are all NOT NULL today), and doing it twice is needless risk to real money records.

## Slice 1 — Collected amounts and receipt reading

Status: landed (PR pending)

### Ask ledger

| # | Their words | Planned change | Status |
|---|---|---|---|
| 1 | "The application must not incorrectly report PHP 500 as collected." (§3.1) | Ambag page sums approved payments, not statement amounts | done |
| 2 | "Maintain separate calculations for" bill amount, own share, collectible, received, outstanding, awaiting verification, waived, overpayments, refunds (§3.1) | One `settlement` helper returns all of them. Refunds and credits don't exist until slices 2 and 9, so they are left out, not shown as zero | done |
| 3 | "Ensure consistency across dashboards, Ambag details, member ledgers, reports, and exports." (§3.1) | Existing screens in Today read the same received figure. Ledgers, reports and exports arrive in slices 7 and 8 and must use this helper | done |
| 4 | "Ensure participant allocations reconcile" / "Never silently modify" / "Explicitly report discrepancies" (§3.2) | Already true: integer centavos, `EXACT_MISMATCH` (`src/lib/split/compute.ts:89`), `tests/split-property.test.ts`. No change | done |
| 5 | "A PHP 500 transfer with a PHP 15 sender-paid fee should ordinarily be recorded as a PHP 500 payment" (§3.3) | Amount labels get roles (sent, fee, total deducted, balance) | done |
| 6 | "Retain the existing client-side Tesseract.js OCR architecture." (§5.1) | Same engine, same self-hosted files | done |
| 7 | "Implement appropriate preprocessing according to image quality" / "Determine effective preprocessing strategies through actual recognition testing." (§5.2) | Try each listed step in the benchmark, keep only those that raise exact matches, record the rest as tried and dropped | done |
| 8 | "Implement an adaptive OCR pipeline" / "Only perform additional passes when necessary." (§5.3) | Full pass, then a cropped pass on the reference area only when the first is not certain; one worker per scan | done |
| 9 | "Implement an extensible provider-parser architecture." P0, P1, P2 (§5.4) | One data table of providers. RCBC and Metrobank also join the "Paid from" list | done |
| 10 | "Improve Reference Extraction" / "Never silently truncate a reference." (§5.5) | New label list, wrapped and hyphenated references, rejection of phones, dates, amounts and plain words; same normalization as the server | done |
| 11 | "Automatic corrections must only occur when validated provider-specific rules make the expected character type unambiguous." (§5.6) | Correct only where the provider's format is digits-only and known; otherwise ask | done |
| 12 | "Targeted Reference Rescanning" (§5.7) | "Fix the reference" panel in the scanner: see the area, read again, pick the area, choose another screenshot | done |
| 13 | "Provide accessible alternatives to any visual region-selection controls." (§5.7) | Native slider moves the same selection (D3) | done |
| 14 | "Low-confidence references must not be silently accepted." (§5.8) | Low: not filled, offered as a button. Medium: filled with "check this" | done |
| 15 | "Preserve manually entered or corrected values during subsequent scans unless the user explicitly agrees to replace them." (§5.8) | Typed fields stay; the scan value appears under them with a "Use this" button | done |
| 16 | "Warn users when a receipt appears to show a failed or pending transaction." (§5.8) | Warning above the results | done |
| 17 | "OCR must never automatically approve or verify a payment." (§5.8) | Unchanged | done |
| 18 | "Investigate worker initialization, cancellation race conditions, timeouts, and mobile memory usage." (§5.9) | Fix the two cancel bugs below, add timeouts, release bitmaps | done |
| 19 | "Do not upload screenshots." / "Do not persist receipt images." / "Do not log raw OCR text." (§5.9) | Unchanged. The image stays in page memory for the fix panel and is released on a new scan or on leaving | done |
| 20 | "Build a representative test dataset using consenting users' redacted payment receipt screenshots." (§5.10) | Drawn receipts only (D4). Real screenshots are not collected in this slice | done |
| 21 | "Target at least 95% exact reference-number recognition" / "Do not claim that OCR accuracy has improved without measured test results." (§5.10, §19) | Same benchmark on today's code first, then after; both tables go in `docs/ocr.md`, labelled as drawn receipts. The 95% target stays **unmeasured** for real receipts and is never claimed | done |
| 22 | OCR research references (§5.11) | Implementer reads the two Tesseract docs. Provider pages are layout hints only | done |
| 23 | "DO NOT redesign the existing user interface." (§2) | Same tiles, buttons and panel styles | done |

### Today

**Money**
- `src/app/admin/ambag/[id]/page.tsx:40` sums `statement.amountMinor` of PAID rows. Approving a different amount keeps the statement amount and sets outstanding to 0 (`src/server/payments/verify.ts`, `approvePayment`), so ₱400 accepted on ₱500 shows ₱500 collected.
- The admin dashboard is already right: it sums approved payments (`src/server/billing/overview.ts:62-68`).
- The member's statement page and its print view (`src/app/(member)/statements/[id]/page.tsx:54-59`) and admin statements (`src/app/admin/statements/page.tsx:151-155`) never show the ₱400.
- `src/server/bills/queries.ts:31` counts people removed by an edit, so the list can say "2 of 3 paid" when only two people are in the ambag.

**Receipt reader**, reproduced with a throwaway test on 2026-12-22. Every wrong value below came back as **high** confidence, so it was filled in:

| Receipt | Read as |
|---|---|
| Amount 500, fee 15, total 515 | ₱515 |
| `IP-20261010-778812` | `20261010` |
| Reference label with an empty value, then "Transaction Date" | `Transaction` |
| Reference label, then `+639171234567` | `639171234567` |
| Reference wrapped on two lines | first line only |
| GoTyme receipt, "Transfer to GCash" | paid from GCash |
| "Transfer failed" | no warning |
| "Confirmation Number", or OCR'd "Ref N0." | nothing found |

- `tests/fixtures/receipts.ts` (`MAYA_WITH_FEE`) and its test assert the total including the fee is right. That expectation is wrong under §3.3 and changes.
- Alphanumeric references over 24 characters are cut (`src/lib/ocr/parse.ts`, `readReference`); the server allows 64.
- Cancel, by reading: tesseract.js `terminate()` never settles the running job (`node_modules/tesseract.js/src/createWorker.js:188`), so the scan promise hangs. Confirmed in the browser: 15 seconds after Cancel the progress bar is still there and "Choose screenshot" is still disabled. Cancelling while the worker is still starting adds the abort listener too late, so the scan runs on (by reading, not reproduced).
- `applyReceipt` overwrites whatever was typed. Confirmed: `TYPED123456` became the scanned number, and a typed amount was replaced too.
- The end-to-end test only checks that the reference is not empty (`e2e/happy-path.spec.ts`), so a wrong one passes.
- Scanner screens: `/pay/[statementId]` and `/s/[token]`, both through `payment-form.tsx`. `BillScanner` (`/admin/ambag/new`, `/edit`) shares `engine.ts`, `image.ts` and `use-image-ocr.ts`, so it gets the cancel fix and must otherwise behave the same.

**Baseline.** `.shots/before/`; how to seed and run is in `.shots/seed/README.md`. The "Dinner" ambag has approved payments of 400, 550 and 500 on three ₱500 shares: today it says ₱1,500 collected, and ₱1,450 is right.

**Tests that must change:** `tests/ocr-parsers.test.ts:62` (fee fixture becomes ₱75.00). No other current expectation conflicts.

### Approach

**A. Money**
1. `src/lib/settlement.ts`: a pure function from statement amount, outstanding, status, approved sum and pending sum to `receivedMinor`, `pendingMinor`, `waivedMinor` (settled for less) and `overpaidMinor`, plus a totals reducer. Cancelled statements add nothing to collectible.
2. A grouped query for approved and pending sums per statement, used by `getBillDetail`, `listStatements` and the member statement page.
3. Screens per States. Remove people taken out by an edit from the list's count.

**B. Receipt reader**
1. **Benchmark first, on unchanged code.** `e2e/ocr-bench/` with its own Playwright config, run by `pnpm ocr:bench`, not in CI. It feeds images through the real payment form and compares fields with labels. Drawn set: each P0/P1 provider, light and dark, low resolution, JPEG-compressed, cropped, slightly rotated, fee, failed, pending, unrelated. It prints exact match, wrong value filled, nothing filled, and time per scan. Images are scanned in several pages at once so a run stays near a minute, with the page count capped so timings aren't skewed; time per scan is measured separately, one at a time, on a few images.
2. `engine.ts`: `openReader(signal)` gives one worker with `read(image, options)` returning text, words, boxes and confidence. Every wait is raced against abort and a timeout, and the worker is always terminated.
3. `image.ts`: keep the decoded image for full-resolution crops; add only the steps the benchmark supports.
4. `providers.ts`: name, aliases, known reference formats. A provider named in the header or logo area beats one in a "to" line. Only formats backed by a published source count as known; for the rest the parser never corrects characters.
5. `parse.ts`: label roles for amounts, the new reference rules, candidates instead of a single guess, failed and pending detection. When only a total and a fee are printed, use total minus fee at medium confidence.
6. `scan-receipt.ts`: full pass; if the reference is missing or unsure, crop around its label from the original pixels and read again (single line, then block); if there is no label, one sparse-text pass. At most three passes. High confidence needs a known format, or two passes that agree.
7. `normalizeReference` moves to `src/lib/reference.ts` so browser and server share it.
8. Scanner panel and "Use this" per Mockups.

Rejected: a different OCR engine or cloud OCR (§5.1, §5.9). Rejected: a provider class hierarchy; a data table does the job.

### Reuse
`formatMinor`, `parsePesosToMinor`, `effectiveStatus`, `useImageOcr`, `applyReceipt`/`detectedFields`, `FromReceipt`, `Button`, the `<details>` styling already in the payment form, the canvas receipt helper in `e2e/happy-path.spec.ts`.

### Not doing
- Partial payments, waiver controls, reversal: slice 2. Approving a different amount works as it does today.
- Bill scanner (`parse-bill.ts`) accuracy.
- A Paste button: the reference box already accepts a paste.
- Stickers still show the billed amount.
- Any claim of 95%: real receipts are not measured (D4).

### States

| Screen | State | After |
|---|---|---|
| Ambag page | exact payments only | same two tiles, true numbers |
| | something waiting for a check | line under the tiles with that amount |
| | accepted less or more | line under the tiles; the person's card shows received against billed |
| | cancelled ambag | collected is what was approved, still to collect is 0 |
| Ambag list | someone removed by an edit | not counted |
| Member statement and print | settled for a different amount | "Received" row, plus the difference |
| Private link page `/s/[token]` | same | "Received ₱400.00" under the sticker |
| Admin statements | same | "received ₱400.00" beside the amount |
| Scanner | idle, reading, error, unrelated image | as today |
| | cancelled at any stage | back to idle at once |
| | taking too long | error that says to enter it by hand |
| | reference sure / check it / unsure / none | filled / filled with a note / offered as a button / fix panel open |
| | failed or pending receipt | warning first |
| | second scan after typing | typed values stay, "Use this" offered |
| | fix panel | area shown, slider, read again |

Widths 390, 820, 1280, light and dark.

### Decisions

| # | Decision | Options | Recommendation | Answer |
|---|---|---|---|---|
| D1 | Order of slices | A: roadmap above, partial payments in slice 2 / B: the brief's phase order | A: §4.4 needs partials, and it rebuilds the payment table once | A (user) |
| D2 | What to call the ₱100 when ₱400 is accepted on ₱500 | A: "Waived" / B: "Accepted less" | A: §3.1 lists "Waived amounts", and the admin already confirms it with a required note (`approvePayment`) | A: "Waived" (user) |
| D3 | Picking the reference area | A: a full-width band, moved by tapping the image or a slider / B: free rectangle by dragging, with separate accessible inputs | A: references sit on a row, and the slider makes one control work for touch, keyboard and screen reader (§5.7) | A: tap or slider (user) |
| D4 | Real receipts | A: you add redacted ones to a gitignored folder and I measure both sets / B: drawn receipts only | A: the 95% target can't be measured otherwise; the build doesn't wait for them | B: made-up receipts only (user) |
| D5 | Mobile scope | Responsive only / Responsive + native feel / Mobile-first | Responsive + native feel: the audit found no baseline gaps (`globals.css:154-173`, `layout.tsx:29`), and earlier slices used it | Responsive + native feel (user) |

### Mockups (text sketch, approved by the user)

```
M1 Ambag page, mixed payments              M1 person card, accepted less
┌─────────────┐ ┌────────────────┐         ┌────────────────────────────────┐
│ Collected   │ │ Still to       │         │ Ana            ₱500.00  (Paid) │
│ ₱1,450.00   │ │ collect ₱1,000 │         │ Received ₱400.00 · ₱100.00     │
└─────────────┘ └────────────────┘         │ waived                         │
₱500.00 of this is waiting for your check. │ [Copy link] [Copy message] …   │
₱100.00 waived · ₱50.00 overpaid           └────────────────────────────────┘

M2 Scanner, reference unsure               M3 Fix the reference (open)
┌ Scan your receipt (optional) ┐           ┌──────────────────────────────┐
│ [Scan another]               │           │ ▾ Fix the reference          │
│ Filled in: amount, date.     │           │ Tap the row with the number, │
│ Is this the reference?       │           │ or use the slider.           │
│ [ 7034 512 840193 ]          │           │ ┌──────────────────────────┐ │
│ ▸ Fix the reference          │           │ │ (screenshot)             │ │
└──────────────────────────────┘           │ │▓▓ Ref No. 7034 512 … ▓▓▓▓│ │
                                           │ └──────────────────────────┘ │
M4 Second scan after typing                │ Row position  ──────●─────   │
 Reference number                          │ [Read this row]              │
 [ 7034512840199            ]              └──────────────────────────────┘
 Receipt says 7034512840193  [Use this]
```

### Assumptions
- Lines under the tiles appear only when not zero.
- Counting only current people in the ambag list is part of "consistency" (§3.1).
- Failed or pending receipts still fill the form, under the warning. A misread word should not block a real payment.
- Limits: 90 s to load the reader (7 MB on the first scan), 45 s per pass.
- Plan-critic did not finish (usage limit), so the main session checked section coverage, broken tests, sibling screens and rate limits itself. Scanning makes no server call, so the benchmark hits no rate limit.
- The drawn receipts are layout guesses, not proof about real apps.

### Done when
- `timeout 900 pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, and `timeout 1500 pnpm e2e` pass.
- Every row of the "Read as" table is a unit test that failed before and passes now.
- Unit tests for settlement: exact, less, more, pending, cancelled, removed.
- End-to-end test asserts the exact reference, cancel returning to idle, and a typed value surviving a scan.
- Typecheck, lint and unit tests run side by side. Build and end-to-end run one after the other, because both write `.next`.
- `pnpm ocr:bench` before and after tables are in `docs/ocr.md`; wrong-value-filled does not rise.
- Network check: scanning sends no request carrying the image or text.
- Shots at every state above.

### Skills
`DESIGN.md`, `PRODUCT.md`, `AGENTS.md` (read the bundled Next docs first); `frontend-a11y` (slider, live region); `mobile-native`; `e2e-testing`.

### You need to do
- [ ] Nothing: no migration and no env var in this slice.
