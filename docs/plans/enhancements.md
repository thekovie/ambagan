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

Status: landed (PR #76)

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

## Slice 2 — Mark as paid, partial payments, waivers, reversal

Status: landed (PR #77)

Start from `origin/main` on a new branch (the local `main` is behind). Paths below are under `src/` unless they start with `tests/`, `docs/`, `drizzle/` or `e2e/`.

### Ask ledger

| # | Their words | Planned change | Status |
|---|---|---|---|
| 1 | "Allow administrators to directly mark an individual's Ambag statement as paid without requiring the member or guest to submit a payment report." (§4.1) | "Mark as paid" on each person's card and each statement row | done |
| 2 | "The outstanding amount is automatically used as the default received amount." (§4.2) | Amount box filled with what is still owed | done |
| 3 | "Make the action available for eligible unpaid and overdue statements belonging to both registered members and guests." / "Support partially paid statements" (§4.2) | Any UNPAID or OVERDUE statement, monthly or ambag, member or guest | done |
| 4 | "Actual amount received. Payment method. Actual payment date. Transaction reference. Notes. Actual payer" / "None of these additional details should unnecessarily block a quick settlement." (§4.3) | Amount up front, the rest behind "Add details", all optional | done |
| 5 | "Do not fabricate a transaction reference." / "Do not fabricate a bank or wallet provider." / "Distinguish the recorded timestamp from the actual transaction date when the latter is unknown." (§4.3) | Stored as empty, shown as "Not specified" and "Recorded Dec 23", never as a payment date | done |
| 6 | "Do not require uploading a receipt screenshot." (§4.3) | None asked for | done |
| 7 | "Record the verified amount" / "Create an audit entry." / "Record the administrator responsible." / "Record the source" / "Preserve the original statement and payment history." (§4.4) | A real payment row with `source = ADMIN`, plus an audit entry in the same transaction | done |
| 8 | "Prevent duplicate collection records." (§4.4) / "Protect against concurrent actions and duplicate approvals." (§4.5) | The form carries its own payment id and the balance it saw; a repeat or a stale balance changes nothing | done |
| 9 | "The default full outstanding amount must be visible during confirmation." (§4.4) | The amount is in the panel and on the button | done |
| 10 | "offer the appropriate partial payment, overpayment, or waiver workflow instead of silently treating the statement as fully settled" (§4.4) | Less: "The rest is still owed" or "Waive the rest", neither preselected. More: recorded as overpaid, with a reason | done |
| 11 | "Approve the existing payment. Correct its details where authorized. Resolve or decline the existing report before recording a separate payment." (§4.5) | With a report waiting, "Review payment" replaces "Mark as paid", and the server refuses too. The amount can be corrected while approving; the reported amount is kept | done |
| 12 | "Update the member's dashboard immediately." / "private payment link" / "Stop outstanding payment reminders." / "unpaid collection lists" / "settlement progress" / "Send the applicable payment confirmation notification." (§4.6) | Refresh every page after the action; reminders already check status; confirmation email with correct partial wording | done |
| 13 | "Provide an audited correction or reversal mechanism" / "Do not permanently delete or silently overwrite" / "Record the reversal reason, administrator, timestamp, and resulting balance." (§4.7, §7.3) | "Undo this payment" with a required reason; the row stays, marked Reversed; balance recomputed; audit entry | done |
| 14 | "Administrator-only." / "Faster than completing the normal member payment-reporting form." / "Protected by an appropriate confirmation step." / "Do not introduce a separate complicated payment-management workflow" (§4.8) | Two presses, inline, no new page | done |
| 15 | "Allow members to settle one statement through multiple payments. Maintain accurate remaining balances." (§7.1) | One function recomputes the balance from payment rows | done |
| 16 | "Unpaid. Partially paid. Under verification. Paid. Overdue. Cancelled." / "Handle combinations of pending verification and partial settlement consistently." (§7.1) | "Partly paid" is worked out from the balance (D1) | done |
| 17 | "Require the administrator to determine whether a mismatched payment represents: A partial payment. An agreed adjustment. An overpayment. An incorrectly reported amount." (§7.2) | Same choice when approving a report, plus the corrected amount | done |
| 18 | "Outstanding balance waivers." / "Never represent a waived amount as money collected." (§7.2) | "Waive the rest" at payment time or later; kept apart from received everywhere | done |
| 19 | "Credits. Refunds. Settlement adjustments." (§7.2) | Overpaid is recorded and shown. Credits and refunds are slice 9, as in the roadmap | done |
| 20 | "provide direct access to that specific payment" / "Preserve the existing Verify page and navigation structure." (§11.4) | "Review payment" opens `/admin/payments#<payment id>` from the ambag card and the statement row | done |
| 21 | "Prevent unauthorized administrator payment overrides." / "Require server-side validation for all financial mutations." (§17) | `requireAdmin` in the action, admin check again inside the transaction | done |
| 22 | Tests listed in §19 for overrides, cash, guests, balances, pending, duplicates, reversal, partial payments, migrations, backups | See Done when | done |
| 23 | "DO NOT redesign the existing user interface." (§2) | Existing disclosure, button, pill and sheet styles | done |

### Today

- Approving always settles: `server/payments/verify.ts:86` sets PAID and 0 owed whatever arrived; `:59-75` needs a note for a different amount. This is the only way to PAID.
- Five payment columns are NOT NULL (destination, sending app, reference, its normalized copy, date), so cash can't be stored honestly.
- Declining leaves the balance alone (`verify.ts:146`), so it is already right for partial payments.
- `settlementOf` derives waived and overpaid correctly, but shows nothing for a partial payment, and `awaitingMinor` is the whole balance even when the report is for less (`lib/settlement.ts:22-32`).

**Things that would corrupt money once partial payments exist:**

| Where | What goes wrong |
|---|---|
| `server/bills/update.ts:179`, guard `server/bills/edit-lock.ts:21` | An edit sets everyone's balance back to the full share, and the guard only looks at status. A person who paid 300 of 500 would owe 500 again |
| `server/billing/statements.ts:32,56,63`, `server/bills/cancel.ts` | A partly paid statement or ambag can be cancelled, and the money received then reads as overpaid |
| `server/billing/penalty.ts:187-189` | Removing late fees can push the balance below zero |
| `server/billing/penalty.ts:46-49` | Any report stops the late fee for good, even with a balance left |
| `server/payments/history.ts:48` | The inner join on method drops a payment with no method |
| `server/email/notification-copy.ts:158-165` | "is confirmed and the statement is marked paid" is false for a partial payment |

### Approach

**A. Data and rules**

1. **Migration.** Rebuild `payment` once. It is this repo's first table rebuild.
   - The five columns become nullable.
   - New: `source` (`MEMBER` default, `ADMIN`), `waived_minor` (default 0), `reported_minor` (what the member said, when the admin corrected it), `payer_name`, `reversed_at`, `reversed_by`, `reversal_reason`. New status value `REVERSED`.
   - `payment_reference_in_use` becomes `WHERE status NOT IN ('DECLINED','REVERSED')`; recreate all five indexes after the rename. `submitPayment` (`submit.ts:60`) and `recordPayment` treat DECLINED and REVERSED references as free.
   - Backfill: an approved payment on a PAID statement with a smaller amount gets `waived_minor = statement amount - payment amount`. Without this, past waivers would come back as debt.
   - Generate with drizzle-kit, then hand-check the SQL. Its `INSERT … SELECT` may name columns the old table lacks; the new columns must be filled with constants. No PRAGMA lines: Drizzle runs all of it in one transaction, where they do nothing. Nothing references `payment.id`, so dropping the old table is safe with foreign keys on.
2. **Waivers live on the payment row that settled the rest.** A later waiver is an `ADMIN` row with amount 0 and `waived_minor` set. Undoing the row undoes the waiver too, and who, when and why are already columns.
3. **`server/payments/settle.ts`: `resettle(t, statementId, now)`.** `outstanding = max(0, amount - sum(approved amount + waived))`. Status: CANCELLED stays; a pending report means UNDER_VERIFICATION; 0 owed means PAID; otherwise OVERDUE or UNPAID by due date. Approve, record, waive and undo all call it. Decline keeps its own code. A cancelled statement stays at 0 owed. `settlementOf` takes `pendingMinor`, and `awaitingMinor = min(pending, outstanding)`, supplied by `getBillDetail` and `listStatements`.
4. **`approvePayment`** takes `receivedMinor` (defaults to what was reported) and `rest: "OWED" | "WAIVE"`. Less without a choice is refused with AMOUNT_MISMATCH, as now. Waiving or overpaying needs a reason (3 to 200 characters); leaving the rest owed doesn't.
5. **`recordPayment`** in `server/payments/record.ts`: client-made payment id, `expectedOutstandingMinor`, amount, `rest`, and the optional details. All in one immediate transaction. Refusals: not an admin, not found, not open, report waiting, ambag being edited, balance changed, reference already in use, date in the future, reason missing. The id check runs before the status and balance checks: the same id returns `changed: false` only for the same statement, the same amount and a row still APPROVED; anything else is refused. The form takes a new id after every success, or a second partial would be dropped silently. `user_id` stays the statement's owner; the payer is only a name. An empty reference is stored as NULL, never `""`.
   - Rows are written APPROVED with `submitted_at` and `reviewed_at` = now and `reviewed_by` = the admin. The waiver or overpayment reason goes in `adjustment_note`, the admin's note in `notes`. A chosen method is `destination_method_id` with no sending app.
   - The admin's date has no time: store that Manila day and show the date only.
   - Audit metadata includes the resulting balance, and the reported amount when it was corrected.
6. **`waiveRest`**: the same guards and its own id. Needs money already received; to forgive a whole statement, Cancel already does that.
7. **`reversePayment`**: approved rows only, reason 3 to 300 characters, idempotent, then `resettle`. Refused while the ambag is being edited or another report is waiting. The reference can be used again. Undoing the last real payment while a separate waiver stands is refused with "Undo the waiver first".
8. **Money guard.** One helper, `hasMoney(t, statementId)` (an approved row with an amount above 0), used by `findEditBlocker`, `cancelStatementIn`, `cancelBill` and `removeLateFee`. It is added to the existing status checks, which stay, so a waiting report still blocks. Undoing the payment lifts the block. Buttons on screen follow the same rule.
9. **Late fees** (`lateDaysOf`): a standing report stops the count only when the statement is PAID or UNDER_VERIFICATION. REVERSED is not standing. The end day is the latest effective date among standing rows: for an admin row the given date, else the recorded day; for a member's report the day it was submitted, as now; for a waiver row the day it was made. Not held against the member: days any earlier report spent waiting, and days an undone payment had the statement reading Paid. Those intervals are merged before subtracting, so overlaps count once. A fee already carried to the next statement stays.
10. **Email.** The approved email says one of: settled, "₱200.00 is still due", or "the remaining ₱100.00 was waived". New `PAYMENT_REVERSED` type (D3). Reminders and "Email request" for a partly paid statement say "₱200.00 left of ₱500.00", not "your share is". `relevance.ts` skips a queued reminder whose amount no longer matches the balance, and a queued confirmation whose payment was undone.
11. **Erasing a member** also clears `payer_name`.

**B. Screens** (after A)

1. `components/amount-outcome.tsx`: amount box, and the choice and reason that appear when it differs from what is owed. Used by Mark as paid and by the Verify page.
2. `components/mark-paid.tsx` and `components/payment-entries.tsx` (payments of one statement, with "Undo this payment" and "Waive the rest"). Both serve the ambag card and the statement row; the Verify history reuses the undo form.
3. "Partly paid" pill and amounts per States.
4. `id={payment.id}` and `tabIndex={-1}` on each Verify card, with a `:target` outline. The link is a plain `<a href>`: a Next `Link` does not update `:target`.
5. Copy: member history title and description, dashboard activity line, guide, privacy page, README, `docs/{payments,billing,database,email}.md`, PROJECT_LOG entry, `docs/architecture.md:37,50`.
6. "Partly paid" is display only: Unpaid's colour with its own icon. The admin status filter is unchanged, so these rows sit under Unpaid or Overdue.
7. Verify history sorts by the undo date when there is one, so undoing an old payment shows up in the 20 rows.

Rejected: a stored `PARTIALLY_PAID` status. About 25 places compare statuses, several would miss it silently, and it can't also say overdue. Rejected: `statement.waived_minor`. It can't tell which decision made the waiver, so undoing a payment would leave it behind. Rejected: a dialog. The app has none, and inline disclosures are its pattern.

### Reuse
`settlementOf`, `receivedByStatement` (extended with waived and pending sums), `normalizeReference`, `parsePesosToMinor`, `formatMinor`, `cleanFreeText`, `isActiveAdmin`, `recordAudit`, `notifyPaymentDecided`, `ConfirmButton`, `NativeSelect`, `DateField`, `toastOnSuccess(guardAction(…))`, the `CancelStatement` disclosure, `foldersUpTo` in `tests/helpers/db.ts`.

### Not doing
- Credits, refunds, one transfer for several statements, editing an ambag someone has paid into: slice 9.
- An activity history screen and a member page with their payments: slice 7. `/admin/members` has no payment links today and gets none here.
- Correcting anything but the amount on a member's report: decline it, or approve and undo.
- Marking several people paid at once.
- An automatic backup before migrating: the owner takes one (below).

### States

| Screen | State | After |
|---|---|---|
| Ambag card | unpaid or overdue | "Mark as paid" outline button; panel per M1 |
| | partly paid | "Partly paid" pill, or "Overdue" past the due date; "Received ₱300.00 · ₱200.00 left"; Mark as paid filled with ₱200.00; Waive the rest; payments list |
| | partly paid, report waiting | "Under verification"; received line; "Review payment" to that payment; no Mark as paid |
| | paid | payments list, each with Undo |
| | removed or cancelled | no new controls |
| | copied message | partly paid: "You have ₱200.00 left of ₱500.00 for …" |
| Ambag page | someone partly paid | tiles from real sums; "waiting for your check" uses the reported amount, at most the balance; Edit and Cancel hidden, with "Someone has already paid" |
| Statement row (admin) | same as the card | same controls; Cancel hidden once money arrived; "Review payment" when waiting |
| Panel | amount less, more, zero, not a number | choice shown, reason shown, error, error |
| | balance changed, report just arrived, being edited, reference in use | message in the panel, typed values kept |
| Verify card | exact | as today, plus "A different amount arrived?" |
| | less or more | amount box and choice open (M2) |
| | opened by link | scrolled to, focused and outlined; if already decided, the page opens at the top |
| Verify history | recorded by admin, waived, undone | "Recorded by you or another admin", "Waived ₱200.00", "Reversed" with reason; missing reference or method reads "Not specified" |
| Member dashboard, statements, statement and print, pay page | partly paid | sticker shows what is left, with "₱300.00 of ₱500.00 paid"; pay form filled with what is left |
| Member payments | recorded by admin, undone | "Recorded by the admin"; "Reversed" with the reason |
| Any payments list | waiver row (amount 0) | "Waived ₱200.00" with "Undo this waiver", never "₱0.00" |
| Member dashboard activity | recorded by admin, waived, undone | "Payment recorded by the admin", "₱200.00 waived", "Payment reversed"; never "You reported" |
| Admin overview stickers | partly paid | shows what is left |
| Private link | partly paid, paid by admin | same lines; paid state without any report |
| | latest payment undone | notice with the reason, like a declined report |
| Names | very long, guest without email | wraps; no email is sent |

Widths 390, 820, 1280, light and dark.

### Decisions

| # | Decision | Options | Recommendation | Answer |
|---|---|---|---|---|
| D1 | How a partly paid statement looks | A: "Partly paid" pill, but "Overdue" wins past the due date, and the sticker shows what is left / B: keep "Unpaid", add only the received line | A: §7.1 lists it as a state, and what is left is the number to act on | A: "Partly paid" (user) |
| D2 | Late fee on a monthly statement after a partial payment | A: keeps counting until the rest is paid / B: stops at the first payment, as the code does now | A: with B, paying ₱1 stops the fee for good (`penalty.ts:46-49`) | A: keeps counting (user) |
| D3 | Email when a payment is undone | A: email the member with the reason and new balance / B: no email, only shown in the app | A: they already got "Payment confirmed", which is now wrong | A: email them (user) |
| D5 | What can be corrected while approving a report (§4.5, "Correct its details where authorized") | A: the amount only / B: also method, date and reference | A: the amount is what moves the balance; for the rest, decline, or approve and undo | A: amount only (user) |
| D4 | Mobile scope | Responsive only / Responsive + native feel / Mobile-first | Responsive + native feel: no baseline gaps found, and slice 1 used it | Responsive + native feel (user) |

**Baseline.** `.shots/before/` (51 shots); running, seeding and reshooting are in `.shots/seed/README.md`.

### Mockups (text sketch, approved by the user)

```
M1 Mark as paid, open                      M1 amount is less
┌────────────────────────────────┐         ┌────────────────────────────────┐
│ Ana            ₱500.00 (Unpaid)│         │ Amount received                │
│ [Copy link] [Copy message] …   │         │ [ 300.00 ]                     │
│ [Mark as paid ▾]               │         │ ₱200.00 less than they owe     │
│ ┌────────────────────────────┐ │         │ ( ) The rest is still owed     │
│ │ Amount received            │ │         │ ( ) Waive the rest             │
│ │ [ 500.00 ]                 │ │         │     Why? [               ]     │
│ │ ▸ Add details (optional)   │ │         │ ▸ Add details (optional)       │
│ │ [✓ I received ₱500.00]     │ │         │ [✓ I received ₱300.00]         │
│ └────────────────────────────┘ │         └────────────────────────────────┘
└────────────────────────────────┘

M1 Add details, open                       M2 Verify card, reported less
┌────────────────────────────────┐         ┌────────────────────────────────┐
│ ▾ Add details (optional)       │         │ Expected ₱500.00               │
│ How      [Not specified     v] │         │ Reported ₱300.00               │
│          (Cash, your methods)  │         │ Difference ₱200.00 short       │
│ When     [Not sure          v] │         │ …reference, date, note…        │
│          (Today, Pick a date)  │         │ Amount that arrived [ 300.00 ] │
│ Reference number [          ]  │         │ ( ) The rest is still owed     │
│ Paid by someone else [      ]  │         │ ( ) Waive the rest             │
│ Note (only admins see it) [ ]  │         │ [✓ Money arrived: approve]     │
└────────────────────────────────┘         │ Couldn't find it? Decline      │
                                           └────────────────────────────────┘
M3 Card, partly paid                       M3 Undo, open
┌────────────────────────────────┐         ┌────────────────────────────────┐
│ Ana       ₱500.00 (Partly paid)│         │ ₱300.00 · Cash · Dec 20        │
│ Received ₱300.00 · ₱200.00 left│         │ ▾ Undo this payment            │
│ [Copy link] [Copy message] …   │         │ Why? (the member sees this)    │
│ [Mark as paid ▾]  Waive the rest│        │ [                          ]   │
│ Payments                       │         │ It stays on record. Ana will   │
│ ₱300.00 · Cash · Dec 20 · Undo │         │ owe ₱500.00 again.             │
└────────────────────────────────┘         │ [Undo payment]                 │
                                           └────────────────────────────────┘
```

### Assumptions
- The open panel, with the amount on its button, is the confirmation step, so its button works on one press. It can be undone. Undo and Waive the rest keep the two-press button.
- Mark as paid also covers monthly statements, not only ambag shares.
- "Cash" is stored as the sending app with no receiving account.
- The payer's name and the admin's note are shown to admins only. The undo reason is shown to the member, like a decline reason.
- The balance shown in the Undo panel is computed from the other payments, not copied from the full share.
- An admin may enter any past date; the 180-day limit stays for members.
- A waiver on its own sends no email; undoing one emails the person when they owe again (user, follow-up 1). The reference of an undone payment can be reused, because a common mistake is recording it on the wrong person; Verify then says it was on an undone payment (user, follow-up 2).
- Payment histories also show the paid date the admin picked (user, follow-up 3).
- A payment can be recorded for a guest or a deactivated member; email follows the existing rules and skips them.

### Done when
- `timeout 900 pnpm typecheck`, `pnpm lint`, `pnpm test` pass side by side; then `pnpm build`; then `timeout 1500 pnpm e2e`.
- Migration test from the previous schema: rows equal before and after, waived backfill, nullable columns, all five indexes with their `WHERE`, `foreign_key_check` clean; a fresh database works; backup and restore of the new schema works.
- Unit tests: a second partial from the same open panel is recorded; undo refused while a waiver stands; waiver-only rows' wording; record (exact, less owed, less waived, more, cash without reference, guest, member, report waiting, edit lock, stale balance, repeated id, id from another statement, reused reference, non-admin); two partials then paid; waive the rest; undo (with waiver, after two payments, twice, overdue afterwards, reference reused); edit, cancel and remove-late-fee refused once money arrived and allowed after undo; late days for partial, actual date and undone; every email wording; skipped stale reminder; payments with no method still listed.
- For every sequence of approve, record, waive and undo in one property test: `outstanding = max(0, amount - received - waived)`, never negative.
- End to end: mark a guest as paid; partial then the rest; undo; "Review payment" lands on the right card.
- Changed on purpose: `tests/verification.test.ts:105-173`, `tests/payment-mismatch.test.ts:6-22`, the `pay()` helper in `tests/settlement.test.ts`, button names in `e2e/happy-path.spec.ts`.
- Shots at every state above, paired with `.shots/before/`.

### Skills
`AGENTS.md` (read the bundled Next docs on forms, server actions and `revalidatePath` first), `DESIGN.md` (candy only for the one action needed now, 44px targets, status is word plus icon plus colour), `PRODUCT.md`; `database-migrations` (rebuild on live data), `security-review` (admin money actions), `frontend-a11y` (disclosures, radio group, errors), `mobile-native`, `e2e-testing`.

### Plan check
Plan-critic checked the balance arithmetic (partial, waive, overpay, correct, undo in different orders) and found it holds. Its 16 factual fixes are in the text above.

**Contract.** `docs/contracts/partial-payments.md`, 131 scenarios. Open questions: `.shots/follow-ups.md`.

### You need to do
- [ ] Before deploying: Admin, Settings, "Back up now", and keep a copy off the server. The payment table is rebuilt on first start.

## Slice 3 — Reminders, messages, acknowledgment, payment form

Status: landed (PR pending)

Branch `feat/reminders-and-pay-ux`, from `origin/main` after slice 2. Paths are under `src/` unless they start with `tests/`, `docs/`, `drizzle/` or `e2e/`. Short names: **pay form** = `app/(member)/pay/[statementId]/payment-form.tsx`, **ambag card** = `app/admin/ambag/[id]/page.tsx` + `bill-actions.tsx`, **private link** = `app/s/[token]/page.tsx`, **statement page** = `app/(member)/statements/[id]/page.tsx`.

### Ask ledger

| # | Their words | Planned change | Status |
|---|---|---|---|
| 1 | "Allow members to access a printable or shareable payment acknowledgment following approval, including administrator-recorded payments." (§12.3) | A page per approved payment, with Print and Share, for members and private-link friends (D5) | done |
| 2 | "Member name. Statement or bill reference. Actual approved amount. Payment date, when known. Payment method, when known. Verification status. Remaining balance." (§12.3) | All seven on that page; an unknown date or method reads "Not specified" | done |
| 3 | "Clearly identify the document as an Ambagan payment acknowledgment, not an official bank receipt or tax document." (§12.3) | Title "Payment acknowledgment" and that sentence on the page, in print and in the shared text | done |
| 4 | "Individual reminders." (§13.1) | "Email reminder" on the ambag card (today's "Email request", ambag only) and per person in "Who still owes" | done |
| 5 | "Reminders to unpaid participants of an Ambag." (§13.1) | "Email everyone who still owes (n)" on the ambag page | done |
| 6 | "Reminders to members with overdue balances." (§13.1) | "Email everyone overdue (n)" in "Who still owes" (D4 for where it lives) | done |
| 7 | "Consolidated reminders for multiple outstanding statements." (§13.1) / "Consolidate reminders where appropriate." (§13.2) | One email or message per person listing everything they owe; automatic ones due the same morning (D3) | done |
| 8 | "Display when a member was last reminded." (§13.2) | "Emailed Dec 20 · Message copied Dec 21" on the card and in the list (D1) | done |
| 9 | "Prevent excessive repeated reminders." (§13.2) | A waiting time between manual emails, checked on the server (D2) | done |
| 10 | "Exclude fully settled statements." / "Account for payments awaiting verification." / "Administrator-confirmed payments must immediately stop unnecessary reminders." (§13.2, §4.6) | Already true for single emails (`server/jobs/reconcile.ts:71`, `server/email/relevance.ts:54`). The combined email is built from live balances when it is sent, so the same holds | done |
| 11 | "Preserve existing automated email reminders." (§13.2) | Same days and same statements; only D3 can change how they are grouped | done |
| 12 | "Respect applicable notification preferences." (§13.2) | None exist. Deactivated people and people without an email are skipped, as now. No opt-out is added | done |
| 13 | "Initial payment requests. Overdue reminders. Remaining balance reminders. Updated bill amounts. Payment acknowledgments." (§13.3) | One message builder with these five wordings, picked from the state of the share | done |
| 14 | "Include only the intended recipient's relevant financial information. Do not expose other participants' private share links or financial details." (§13.3) | Built per person from their own rows; tested with a bill of several people | done |
| 15 | "Support native mobile sharing where available. Maintain clipboard copying as a fallback. Do not introduce an unnecessary external messaging SDK." (§13.4) | "Share" button through `navigator.share` where the browser has it; Copy stays | done |
| 16 | "Reduce unnecessary scrolling when multiple payment methods are available. Allow the selected destination to determine relevant: Account details. QR code. Instructions. Payment reporting destination." (§14.1) | Pick the method first; only its details show, and the report uses the same pick | done |
| 17 | "Exact payment amount. Account number. Transaction reference information." (§14.2) | Copy buttons for the amount, the account number and the statement reference (to put in the transfer note) | done |
| 18 | "Improve contextual clipboard success feedback. Clearly communicate clipboard permission failures and manual-copy alternatives." (§14.2) | "GCash account number copied"; on failure a visible line says it is selected and how to copy by hand | done |
| 19 | "Retain QR image downloading. Provide guidance for paying using a QR image saved on the same phone. Improve broken-image handling." (§14.3) | Save stays; a "Paying on this phone?" line; a broken image hides Save and says what else to do | done |
| 20 | "Do not direct members to an account number if none exists. Provide alternatives for QR-only payment methods." (§14.3) | Wording depends on what the method has; QR-only with a broken image points to another method or the admin | done |
| 21 | "Clearly distinguish: Payment reporting. Awaiting verification. Confirmed payment. Declined payment. Partial settlement. Provide appropriate next actions." (§14.4) | One notice for the latest payment on the statement page, pay page and private link; declined is missing on the first two today | done |
| 22 | "Preserve user-entered fields following recoverable errors." (§14.4) | Fix the pay form: selects go back to their first choice after an error | done |
| 23 | "Prevent duplicate submissions during retries and uncertain connection conditions." (§14.4) | The report carries its own id; sending again after a lost answer finds the saved report and shows success | done |
| 24 | "Under verification → Awaiting confirmation. New link → Regenerate private link. Report it again → Resubmit payment. Sending app → Paid using. Accepted different amount → Payment adjustment." / "Apply clearer wording contextually." (§14.5) | See Wording below | done |
| 25 | "Do not unnecessarily rename existing navigation destinations or established terminology." (§14.5) | Verify, History and Statements keep their names | done |
| 26 | "DO NOT redesign the existing user interface." (§2) | Existing rows, radio cards, buttons, notices and print styles | done |

### Today

- **Reminders.** The daily job emails UNPAID and OVERDUE statements one by one: new, due tomorrow, due today, and 1, 8, 15 and 22 days late (`server/jobs/reconcile.ts:38-81`). By hand there is only "Email request" on an ambag card (`server/bills/request.ts`). Monthly statements have no manual reminder at all. Nothing shows when someone was last emailed. `email_log` rows are deleted after 90 days.
- **Messages.** "Copy message" exists only on ambag cards, with two wordings written inline (`app/admin/ambag/[id]/page.tsx:131-135`). No `navigator.share` anywhere.
- **Pay page.** Every method is shown in full, one under another (`components/payment-methods-list.tsx:33`), then the form asks for the same choice again (pay form `:231-257`).
- **Print.** Only the statement page prints. Friends on a private link see no list of their payments.

**Bugs found on the way, fixed here because this slice builds on them:**

| # | Where | What goes wrong |
|---|---|---|
| B1 | pay form `:220` | `action={action}` lets React reset the form after an error: the radio and the "Paid from" select return to the first choice in the page while the state still shows the pick, so the next Send can report the wrong account. Reproduced for the radio in a minimal component, not yet on the real page |
| B2 | `app/admin/ambag/[id]/page.tsx:131-135` | "Copy message" asks people who have paid, or whose ambag is cancelled, to pay; an overdue one reads "due" with a past date |
| B3 | `server/email/relevance.ts:30`, `server/email/queue.ts:235` | After a guest's mistyped email is corrected, mail still queued, or resent from Emails, goes to the old address, with a working private link in it |
| B4 | `server/share/token.ts:75` | A link stops working 90 days after the due date even when money is still owed, so a reminder for an old debt carries a dead link (D6) |
| B5 | `server/bills/request.ts:35-42` | Says "Emailed to …" and writes the audit row even when nothing was queued; an overdue share still gets "Your ambag is ready" |
| B6 | `components/qr-image.tsx:18` | A broken QR says "Use the account number above" even when the method has none |
| B7 | `components/copy-field.tsx:33` | Says "Link copied" for account and reference numbers; when copying is blocked it shows nothing |
| B8 | `app/admin/notifications/page.tsx:19` | Three email types show their internal names |

### Approach

**A. Data and rules**

1. **Migration 0008.** Two nullable columns on `statement`: `last_emailed_at` and `last_messaged_at`. Plain `ADD COLUMN`, no rebuild. Backfill `last_emailed_at` from the newest SENT asking email per statement still in `email_log`. "Asking email" = `SOA_GENERATED`, `DUE_TOMORROW`, `DUE_TODAY`, `OVERDUE`, `BILL_UPDATED`, `REMINDER`; one exported list, shared with `relevance.ts`. The columns hold no personal data.
2. **`last_emailed_at` is set where the queue marks a row SENT**, in the same transaction. `deliver` returns the statement ids it really listed (extend `DeliverOutcome`), and only those are marked, only while the row's address is still the person's. So it is never set for a failed or skipped email. While one is waiting to go out, screens say "Email on its way".
3. **New email type `REMINDER`** covering one or more statements. The queue row stores only the statement ids. The lines, amounts and links are built when it is sent, from what is still UNPAID or OVERDUE then; if nothing is left it is skipped. Subject "Still to pay on Ambagan", which stays true if a line drops out. 
   - The row has a user and no `statement_id`, so `skipReason` handles REMINDER before its single-statement checks (`relevance.ts:41-52` would skip every one): skip when none of the ids is still owed, and when the payload is empty (an erased person). It never throws.
   - Heading "Still to pay"; one line per statement with name, amount left and "due" or "was due" date. A member gets one button to `/dashboard`. A guest's lines each carry that ambag's own private link, made at send time and never stored, so `email-frame.ts` learns a list of links, in HTML and text. One line left reads like a single reminder.
   - Add the type to `EMAIL_TYPES`, `NOTIFICATION_TYPES`, `copyFor`, `MOOD` and `TYPE_LABELS`.
4. **`server/reminders/remind.ts`**, admin only, immediate transaction, returns what happened per person (`SENT`, `TOO_SOON`, `ON_ITS_WAY`, `NOT_OWED`, `NO_EMAIL`, `INACTIVE`):
   - `remindStatement`: replaces `sendPaymentRequest`. Overdue uses the OVERDUE wording; not overdue and never emailed keeps "Your ambag is ready"; otherwise REMINDER with one line.
   - `remindPerson`: everything that person owes, overdue first.
   - `remindBill`: `remindStatement` for each share still owed on one ambag, so single and bulk read the same.
   - `remindOverdue`: `remindPerson` for everyone with something overdue.
   - The wait (D2) is per statement, checked inside the transaction. "On its way" = a PENDING or SENDING row of an asking type, sent to the person's current address, whose `statement_id` or payload ids include the statement. A row to a corrected address doesn't count, or fixing a typo would block the new email.
   - For a combined reminder: if every owed statement is inside the wait or already on its way, send nothing and answer TOO_SOON or ON_ITS_WAY. Otherwise send one email listing all owed statements.
   - Dedupe keys of manual emails carry the timestamp, never the day.
   - An audit row `statement.reminded` per statement, only when something was queued.
   - Bulk buttons use the two-press confirm with the count, and answer "Emailed 3. Skipped 2: 1 emailed in the last 24 hours, 1 has no email." One person: "Emailed in the last 24 hours. You can send again after Dec 24, 2:10 PM." or "An email is already on its way."
   - These actions and the one in 7 revalidate `/admin/ambag/[id]` and `/admin/statements`; today's action revalidates nothing.
5. **Changing a guest's email** clears `last_emailed_at` on their open statements, so the corrected address can be emailed at once. `skipReason` skips a queued row whose address is no longer that person's (B3). Resend uses the person's current address.
6. **Automatic reminders** (D3): group the day's due and overdue reminders per person. One stays exactly as today; two or more become one `REMINDER` keyed by person and Manila day. Running the job again that day must not send again: first leave out a statement whose own reminder key exists, or that is listed in the payload of that person's combined email for that day. "New statement" emails stay separate.
7. **`last_messaged_at`** is set by a small admin action after a successful Copy message or Share. Only for UNPAID and OVERDUE statements (a copied thank-you is not a reminder); a combined message marks every statement it lists; sharing an acknowledgment never calls it. It never blocks an email and never delays the copy; if it fails, the copy still counts as done.
8. **`submitPayment` takes an id made with the page** (`submissionId`, a UUID checked at the boundary, optional in `PaymentInput`), used as the payment's id. Made on the server like `recordId` (`app/admin/ambag/[id]/page.tsx`), since `crypto.randomUUID` is missing on plain http, and held in state so a refresh doesn't change it. A refusal writes no payment, so the id can be reused.
   - The check runs first, before status, edit lock, revision, destination and reference. Same person, statement and every detail typed (amount, reference, destination, date, "Paid using", note), and the saved report is still waiting or approved: success, nothing written. Same person and statement but different details: refused with "Your first report already arrived. Check History." (private link: "Reload this page."), because silently keeping the old details would hide the correction. The same refusal answers a repeat of a report since declined or reversed: "sent" would hide that it has to be resubmitted. Anyone or anything else: NOT_FOUND.
   - The unknown-outcome message becomes "We couldn't confirm it was sent. Your details are still here. Send again: it won't be recorded twice."
9. **Private links** stay valid while the share is UNPAID, OVERDUE or UNDER_VERIFICATION; once settled or cancelled, the 90 days run from the later of the due date and the settlement (latest approved `reviewed_at`, or `cancelled_at`). Otherwise a debt paid late would lose its link, confirmation and acknowledgment the moment you approve it (D6).

**B. Messages and sharing**

1. `lib/share-message.ts`: pure functions, no React, unit tested.

| State | Message |
|---|---|
| unpaid, never edited | Hi Ana! Your ambag for Beach trip is ₱500.00, due Dec 30, 2026. See how it was split and how to pay: LINK |
| unpaid, ambag edited since | Hi Ana! Beach trip was updated. Your share is now ₱500.00, due Dec 30, 2026. See … LINK |
| partly paid | Hi Ana! We got your ₱300.00 for Beach trip, thank you. ₱200.00 is left, due Dec 30, 2026. See … LINK |
| overdue | Hi Ana! A reminder: ₱500.00 for Beach trip was due Dec 19, 2026. See … LINK. Partly paid: "₱200.00 left of ₱500.00 for Beach trip was due …" |
| several, one person | Hi Ana! You still have ₱1,549.00 to pay on Ambagan: then one line each, overdue first; a member gets one `/dashboard` link at the end, a guest gets each ambag's own link on its line |
| paid | Hi Ana! We got your ₱500.00 for Beach trip. All settled, thank you! LINK |
| waiting, cancelled, removed | no message button |

   The paid amount is the money received, never the share when they differ. An edited ambag is `bill.revision > 0`. A monthly statement reads "your Spotify October 2026 share" and links to `/statements/<id>`. Someone owing one thing gets the single wording.
2. `components/share-text.tsx`: "Share" (only where `navigator.share` exists, decided after mount) and "Copy message". Closing the share sheet does nothing; any other share error falls back to copying. Used by the ambag card, "Who still owes" and the acknowledgment.
3. `CopyField` gets the spoken text from its label and a visible failure line. The amount copies as `500.00`, without ₱ or commas.

**C. Screens**

1. **Ambag card**: M1. "Email reminder" replaces "Email request". Bulk button under the "Everyone's share" heading when at least two people still owe.
2. **"Who still owes"**: M2, on admin Statements (D4), built like "Late fees building up".
3. **Paying**: M3. `components/pay-flow.tsx` (client) holds the picked method for both steps. `PaymentMethodsList` becomes the pay form's radio rows with only the picked one open (D8); with one method there is no choice and no "Change". When the server refuses the method, refresh the page and say "GCash is no longer available. Check where you sent the money." Used on the pay page and private link, and on the statement page without the report form. The form sends the pick in a hidden input and shows "Sent to GCash" with "Change", which moves focus to the picker. The form uses `keepValues` (B1).
4. **Acknowledgment**: M4. `components/payment-acknowledgment.tsx`, served at `/payments/[id]` (member, ownership in the query) and `/s/[token]/payments/[id]` (`requireShareAccess` first, and the payment must belong to that link's statement). Not found for pending, declined and waiver-only rows. A reversed payment opens, says "Reversed", and has no Share. Balance reads "Remaining balance, as of today's date". Linked from History, the statement page and the private link, which each list approved payments. Payer name and the admin's note never appear. Rows appear only when there is something to say: "Waived ₱200.00", "Paid ₱50.00 more than was due", and no Reference row without one. The statement page and private link get a "Payments" list: approved payments with money, oldest first, `entryLine` plus a "Payment acknowledgment" link.
   Print: `<style>@page{margin:0}</style>` inside the component, so it applies to that route only, with padding on the sheet; this removes the browser's own header and footer, which would print the guest's private link. The private-link layout's header and footer are hidden in print.
5. **Latest payment notice**: M5. `lib/payment-entry.ts` gains the declined, waiting and confirmed wordings next to `reversedNotice`; the three pages use it. One notice per page: it replaces the status, declined and reversed blocks there now, so nothing is said twice. The latest row decides: waiting; declined or reversed while still payable; approved and still owing (total received, and never "₱0.00 confirmed" after a waiver); paid; cancelled keeps today's text.
6. **Emails list**: names for every type (B8).

**D. Wording**

| Now | After | Where |
|---|---|---|
| Under verification, Awaiting verification, Waiting for check | Awaiting confirmation | `lib/status.ts:11`, `lib/statement-view.ts:35`, `components/payment-pill.tsx:7`, guide, README, `PRODUCT.md`, `docs/payments.md` |
| New link | Regenerate private link | ambag card, error text in `app/admin/ambag/actions.ts:103` |
| Report it again | Resubmit payment (and "resubmit it" in sentences) | History, declined email, private link, guide, docs |
| Paid from | Paid using | pay form, Verify page, guide, privacy page, README |
| Accepted with a different amount | Payment adjustment | Verify history, `app/admin/payments/actions.ts:29-30`. "A different amount arrived?" stays: it is a question, not a label |

The stored status `UNDER_VERIFICATION` does not change.

Rejected: a `reminder` table (two columns answer both questions). Rejected: reading "last reminded" from `email_log` (deleted after 90 days, and a combined email covers several statements). Rejected: a toast or dialog for the acknowledgment (it has to print).

### Reuse
`notifyStatementEvent`, `enqueueEmail`, `skipReason`, `resolveShareLink`, `shareLinkPath`, `requireShareAccess`, `keepValues`, `guardAction`, `ConfirmButton`, `CopyField`, `PrintButton`, `Sticker`, `reversedNotice`, `settlementNote`, `receivedLine`, `listPaymentsForUser`, the letterhead and details list of the statement page (moved into a shared component, not copied), the row style of "Late fees building up", the id check in `recordPayment`.

### Not doing
- Notification preferences, SMS, a Messenger integration, scheduled or custom-text reminders.
- Reminding people whose payment is waiting for you.
- Exports, itemized print, collection summaries (slice 8); a page per member (slice 7).
- Keeping a half-filled report after the page itself reloads (slices 5 and 10).
- PDF files made by the server: Print, then "Save as PDF".
- An acknowledgment number: the statement reference and the payment's own reference identify it.

### States

| Screen | State | After |
|---|---|---|
| Ambag card | unpaid, overdue, partly paid | message for that state; Share where supported; "Emailed …", "Message copied …" or neither |
| | emailed too recently | "Email reminder" stays; pressing it says when the next one is allowed |
| | email waiting to go out | "Email on its way" |
| | guest without email | "Add their email" as today; copy and share work |
| | waiting for you | Copy link only, no message |
| | paid | paid message; link; no reminder |
| | cancelled, removed | no message; as today |
| | copying blocked | text shown to copy by hand, as today |
| Ambag page | two or more owe; one; none | bulk button with count; none; none |
| Who still owes | several people, one with many statements | overdue first, total, count, last emailed and messaged |
| | nobody owes | section hidden |
| | nobody overdue | list without the bulk button |
| | long name, guest without email | wraps; Share and Copy only |
| | deactivated person who still owes | listed as "Deactivated", no buttons: their links don't work |
| Bulk result | all sent, some skipped, none sent | says how many and why |
| Pay page, private link | several methods; one; none | M3; same without radios; today's text |
| | method with number and QR, number only, QR only | only what it has |
| | QR missing | no Save; use the account number, or another method, or ask the admin |
| | validation error, refusal, unknown outcome, retry after a saved report | every field and pick kept; message; success on retry |
| | picked method switched off meanwhile | first available is picked and the line in C3 says so |
| | latest payment declined, reversed, partial | M5 notice with reason and next step |
| Statement page | awaiting, declined, reversed, partial, paid | M5 notice; acknowledgment links |
| Acknowledgment | member and private link; reported, admin-recorded without date or method, partial, with a waiver, overpaid, reversed | M4; "Not specified"; balance; waiver line; overpaid line; "Reversed" |
| | someone else's payment, pending, declined, waiver-only | not found |
| | print | one page, letterhead, no dock, no link address |
| Emails | combined with 2+, one, one settled before sending, all settled, address changed | lines; one line; dropped; skipped; skipped |
| Daily job | one due, two due, run twice, one paid between runs | as today; one combined; no repeat; no repeat |

Widths 390, 820, 1280, light and dark.

### Decisions

| # | Decision | Options | Recommendation | Answer |
|---|---|---|---|---|
| D1 | What counts as "last reminded" | A: show emails and copied or shared messages separately / B: emails only | A: guests can have no email, so with B their line would always be empty. Copying can't prove you sent it, so it says "Message copied", never "Reminded" | A: both, shown separately (user) |
| D2 | Wait between manual reminder emails, counted per bill | A: 24 hours / B: 3 days / C: 1 hour | A: today it is 5 minutes (`request.ts:11`). Per bill, not per person, so today's new ambag doesn't block a reminder about an old debt | A: 24 hours (user) |
| D3 | Several automatic reminders on one morning | A: join them into one email / B: leave them separate | A: someone late on three plans gets three emails at once today (`reconcile.ts:71-81`) | A: join into one (user) |
| D4 | Where "Who still owes" lives | A: Statements page / B: Members page / C: Overview | A: it already holds "Late fees building up" and every statement; member rows are full of controls | A: Statements page (user) |
| D5 | One acknowledgment per | A: payment / B: statement, listing its payments | A: §12.3 asks for one amount, date and method, and partial payments happen on different days | A: per payment (user) |
| D6 | Private links for old debts | A: keep working while money is owed / B: keep the 90-day end and leave the link out of the reminder | A: with B the friend can't see or report it. Cost of A: a link that leaked stays open until it is paid or replaced | A: keep working while owed (user) |
| D8 | Picking a payment method | A: details open under the picked row (M3a) / B: chips, details below (M3b) | A: it is the pay form's own radio row (pay form `:235-257`), and account names stay visible | A: M3a (user) |
| D7 | Mobile scope | Responsive only / Responsive + native feel / Mobile-first | Responsive + native feel: the audit found no gaps, and slices 1 and 2 used it | Responsive + native feel (user) |

### Mockups (text sketch, approved by the user)

```
M1 Ambag card, overdue, on a phone         M1 Ambag page heading
┌────────────────────────────────┐         ┌────────────────────────────────┐
│ Ana          ₱500.00 (Overdue) │         │ Everyone's share               │
│ Emailed Dec 20 · Message copied│         │ [✉ Email everyone who still    │
│ Dec 21                         │         │    owes (3)]                   │
│ [⇪ Share] [Copy message]       │         │ → Sure? Email 3 people         │
│ [Copy link] [✉ Email reminder] │         │ → Emailed 2. Skipped 1: emailed│
│ Regenerate private link        │         │   in the last 24 hours.        │
│ [Mark as paid ▾]               │         └────────────────────────────────┘
└────────────────────────────────┘

M2 Who still owes (admin Statements)
┌──────────────────────────────────────────────────────────┐
│ Who still owes (4)                                       │
│ [✉ Email everyone overdue (2)]                           │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ Ana                                       ₱1,549.00  │ │
│ │ 3 to pay · 1 overdue · Emailed Dec 20                │ │
│ │ [⇪ Share] [Copy message] [✉ Email reminder]          │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ Gab (Guest)                               ₱1,250.00  │ │
│ │ 1 to pay · Message copied Dec 21                     │ │
│ │ [⇪ Share] [Copy message]                             │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘

M3 Details open under the picked method
┌────────────────────────────────┐
│ 1. Send the money              │
│ Amount    [ 500.00    ] [Copy] │
│ Put this in the transfer note  │
│ [ AMBAG-2612-Q0001    ] [Copy] │
│ Where will you send it?        │
│ (•) GCash                      │
│     Kovie V.                   │
│     [ 0917 123 4567   ] [Copy] │
│     [QR]  [Save QR image]      │
│     Paying on this phone? Save │
│     the QR, then open it from  │
│     your app's QR scanner.     │
│ ( ) Maya · Kovie V.            │
│ ( ) BPI · Kovie V.             │
├────────────────────────────────┤
│ 2. Tell us what you sent       │
│ Sent to GCash · Change         │
│ [Read my receipt] …            │
│ Reference number, Paid using … │
└────────────────────────────────┘

M4 Payment acknowledgment                  M5 Statement page, declined
┌────────────────────────────────┐         ┌────────────────────────────────┐
│ Ambagan  Payment acknowledgment│         │ (sticker: ₱299.00 Overdue)     │
│ ✓ Confirmed         ₱300.00    │         │ ⚠ Your ₱299.00 report was      │
│ Name            Ana Reyes      │         │   declined: I can't see this   │
│ For             Beach trip     │         │   transfer in my GCash.        │
│ Statement       AMBAG-2612-Q…  │         │   Resubmit payment             │
│ Paid on         Dec 20, 2026   │         └────────────────────────────────┘
│ Method          GCash          │         M5 awaiting
│ Reference       5000000007919  │         ┌────────────────────────────────┐
│ Status          Confirmed      │         │ ⧗ You reported ₱300.00 on      │
│ Remaining balance, as of       │         │   Dec 20. The admin will check │
│ Dec 23, 2026    ₱200.00        │         │   that the money arrived.      │
│ This is an Ambagan payment     │         └────────────────────────────────┘
│ acknowledgment, not an official│         M5 confirmed, part paid
│ bank receipt or tax document.  │         ┌────────────────────────────────┐
│ [⇪ Share] [Print]              │         │ ✓ ₱300.00 confirmed. ₱200.00   │
└────────────────────────────────┘         │   left. Payment acknowledgment │
                                           └────────────────────────────────┘
```

### Assumptions
- Every email that asks for money counts as "Emailed", including the first request and the edit notice, because the person hears "please pay" each time.
- "Transaction reference information" (§14.2) is the statement reference, the only one that exists before paying. The payment's own reference is on the acknowledgment.
- Reminders sent by the daily job ignore the 24-hour wait, so none of today's notices are lost; a manual one after them does not.
- "Resend" on the Emails page also ignores it: it is a deliberate repeat.
- The shared acknowledgment is text with all seven items of §12.3 and the "not an official receipt" line, without any link, because a guest's link is a credential and a member's needs signing in.
- The paid message on the ambag card may carry the person's own link, as today: it goes to that person.
- Safari may still print a page's address whatever the page asks for, so the private link's acknowledgment says next to Print: "Turn off headers and footers so your private link isn't printed."
- Ambag messages keep using the private link for members too, as today.

### Done when
- `timeout 900 pnpm typecheck`, `pnpm lint`, `pnpm test` pass side by side; then `pnpm build`; then `timeout 1500 pnpm e2e`.
- Migration test from 0007: rows unchanged, backfill right, fresh database works, a 0007 backup restores.
- Unit tests: every message in B1, with nobody else's name, amount or link in it; each reminder result; the wait at 23:59 and 24:01; two presses at once send one email; `last_emailed_at` unset after failed and skipped sends; combined email drops settled lines and is skipped when none are left; guest lines each carry their own link and no link is stored in the queue row; address changed while queued, and resend after a change; daily job: one, two, twice in a day, one paid between runs; report sent twice with one id, and with that id by someone else; link valid at 200 days while owed, dead 91 days after the later of due date and settlement; a corrected address emailed at once while the old row is queued; the same report id with a changed amount refused; acknowledgment refused for another person's, pending, declined and waiver-only payments, for member and link; reversed wording; no payer name or admin note.
- End to end, with two methods seeded: pick the second, fail validation, send, and the report names the second (B1); declined, then resubmitted; remind one, remind all; open and print an acknowledgment as member and guest; copy with the clipboard blocked; `navigator.share` stubbed for success, closed and failed.
- Changed on purpose: strings in `e2e/happy-path.spec.ts`, `tests/statement-view.test.ts:19`, `tests/payment-request.test.ts`, `tests/scheduler.test.ts`, `tests/email-relevance.test.ts`, `tests/ambag-display.test.ts`, `tests/partial-payments.test.ts`, `tests/share-token.test.ts:108` and `tests/share-report.test.ts:95` (unpaid links no longer end), `tests/contract/partial-payments.contract.test.ts:1519` (a second email while the first is queued).
- Docs: `docs/{authentication,email,payments,billing,database,architecture}.md`, guide, privacy page, README, PROJECT_LOG.
- Shots at every state above, paired with `.shots/before/`.

### Skills
`AGENTS.md` (read the bundled Next docs on forms, server actions, `revalidatePath` and dynamic routes first; no `loading.tsx` under `/s/[token]`, it turns not-found into 200), `DESIGN.md` (one candy button per screen, 44px targets, status is word plus icon plus colour), `PRODUCT.md`; `security-review` (private links, authorization), `frontend-a11y` (radio group, live messages), `mobile-native` (share, touch), `database-migrations`, `e2e-testing`.

**Baseline.** `.shots/before/`; how to seed and reshoot is in `.shots/seed/README.md`.

### Agreed after the build
- The pay page keeps "Pay from your own wallet or bank app using one of these, then come back here.", which sketch M3 left out by mistake (user).
- The amount and transfer-note copy boxes are on the pay page and private link only, not the statement page (user).
- Kept (user): "Back" links on the acknowledgment pages, "Who still owes" above "Late fees building up", the guide step "Chase what's still owed", the privacy line about reminder dates.

### Changed during verify
- The reversed notice offers "Resubmit payment", unless what was undone was a waiver.
- A waiver recorded on its own shows on the acknowledgment of the statement's newest payment.
- The ambag card's reminder action moved to `app/admin/statements/actions.ts` (`remindStatementAction`).
- From the follow-ups (user): a resend with an edited date, "Paid using" or note is refused like any other change; Members has "Change email" for guests who already have an address.
- Contract: `docs/contracts/reminders-and-reports.md`. Follow-ups: `.shots/follow-ups.md`.

### Plan check
Plan-critic confirmed bugs B1 to B8 in the code. Its 23 fixes are in the text above; its three questions became D8, the wording of D2 and the Safari assumption.

### You need to do
- [ ] Still open from slice 2, before deploying: Admin, Settings, "Back up now", and keep a copy off the server.
- [ ] After deploying: try Share from your phone once, over https (it does not appear on plain http).
