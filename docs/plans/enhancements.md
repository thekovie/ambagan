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

Status: landed (PR pending)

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
