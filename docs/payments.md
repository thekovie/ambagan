# Payments

Members pay **outside** the app (to whichever payment methods the admin has added: GCash, Maya, a bank account, anything), then *report* the payment. An administrator checks the receiving account and approves or declines, or records money that was never reported. No money moves through this application, no banking API is used, and no receipt image is ever kept.

## Payment methods

Admin-added destinations (`/admin/settings`: add any name, delete one nobody has paid to yet; one that past payments point to can only be switched off): display name, account holder, account number, instructions, QR image, on/off. A method can only be switched on when it is payable (a recipient plus a number or a QR). QR images live in `ASSETS_DIR` (never `public/`), are validated by signature (PNG/JPEG/WebP; SVG refused, 1.5 MB cap) and served by an authorised route: signed-out visitors get 401, members only see active methods. See PROJECT_LOG.md for the review notes.

## Reporting a payment (`submitPayment`)

Member page: `/pay/[statementId]`. Fields: destination (one of our accounts), **sending app** (their own app/bank, stored separately), amount, reference, transaction time (read as Manila time), optional note. The optional receipt scanner (see `ocr.md`) can pre-fill them; only these structured fields reach the server.

One immediate transaction:

1. The statement must belong to the member (otherwise "not found") and be `UNPAID` or `OVERDUE`.
2. The destination must be active.
3. The reference, normalised (case, spaces and punctuation ignored), must not already be in use by a payment that is neither declined nor reversed.
4. Insert a `PENDING` payment, move the statement to `UNDER_VERIFICATION` (its balance is **not** touched), write an audit entry.

Backed by the database: partial unique indexes allow **one pending payment per statement** and **a reference only once** among payments that are neither declined nor reversed. A different amount is allowed but flagged to the member and to the admin.

Validation: the date must survive a round trip (JavaScript silently rolls Sep 31 forward to Oct 1, so impossible dates are explicitly rejected); amount greater than 0 and at most PHP 1,000,000; reference 6+ alphanumerics (letters, digits, spaces, dashes, dots and underscores); transaction time not more than 24 h ahead and within 180 days; sending app 1-40 characters; note up to 300.

**Sending a report twice.** The pay page carries a `submissionId` made on the server, used as the payment's id. A retry with the same id and the same details succeeds without writing anything, and is checked before every other rule (the first try already changed what they test). Different details, or a report declined or reversed since, are refused ("Your first report already arrived"), and anyone else gets "not found". A refused report writes nothing, so its id can be used again.

## Verification (`approvePayment` / `declinePayment`)

Admin page `/admin/payments` shows, per pending report: what the statement owes vs. what the member says they sent, which account to look in, the sending app, the reference (copyable), the time they gave, their note, earlier declined attempts for the same statement, and whether the reference was declined before or was on a payment that was undone. The page states plainly that no receipt is stored, so the transaction in the admin's own account is the evidence.

**Approve** (only an active admin, re-checked in the domain even though the action checks too): one immediate transaction marks the payment `APPROVED` (reviewer, time), recomputes the balance, and writes an audit entry.
- **Idempotent:** approving an already approved payment again returns success with no change (with a different amount it is refused, still with no change) and no second audit entry; the original decision time is kept.
- **Amount:** the admin can correct the amount to what arrived; the member's figure is kept in `reported_minor`. If less arrived than is owed, the admin must choose "still owed" or "waive the rest". Waiving or accepting more needs a reason (3 to 200 characters, enforced on the server); leaving the rest owed doesn't.
- The status check is repeated inside the UPDATE, so two admins cannot both decide the same payment.

**Decline:** needs a reason (3 to 300 characters, shown to the member). The original submission is preserved, the payment becomes `DECLINED`, the statement goes back to `UNPAID` (or `OVERDUE` if its due day has passed), and the member can resubmit it, even with the same reference. A repeated decline is a no-op; an approved payment cannot be declined.

Both actions need a two-step confirm in the UI.

## Recording, waiving and undoing

- **Mark as paid** (`recordPayment`, on a statement row or an ambag card): for an `UNPAID` or `OVERDUE` statement. It writes an approved row with `source = ADMIN`. The amount is filled in with what is left; how (including cash), date, reference, payer and note are optional, and nothing is made up when left empty. The form carries its own id and the balance it saw, so a repeat or a stale screen changes nothing. One press: the amount is on the button.
- With a report waiting it is refused: approve or decline the report first.
- **Waive the rest** (`waiveRest`): for a partly paid statement. Stored as a row with amount 0 and `waived_minor`, never counted as received.
- **Undo** (`reversePayment`): an approved row becomes `REVERSED` with who, when and why, and the balance is recomputed. The row is never deleted and its reference can be used again. The member is emailed; for a waiver, only when something is owed again. Refused while a report is waiting, while the ambag is being edited, or while undoing the last real payment would leave a separate waiver standing.
- Once money has arrived, the statement can't be cancelled, its ambag can't be edited or cancelled, and late fees can't be removed from it, until the payment is undone.

## Partial payments

A statement's balance is its amount minus everything approved (received plus waived), worked out in one place, `resettle` (`src/server/payments/settle.ts`). "Partly paid" is display only, derived from that balance; an overdue or waiting statement keeps its own pill.

## Member views

- `/payments`: history with status (Awaiting confirmation / Approved / Declined / Reversed), who recorded it, the decline or reversal reason a "Resubmit payment" link, and a "Payment acknowledgment" link for approved payments. Payer names and admin notes are never shown to members or guests.
- Statement pages show the contextual action per status (Submit payment, View submission, View payment details).

**Paying.** The pay page and private link (`components/pay-flow.tsx`) pick the method first; only its account details, QR and instructions show, and the report names the same method. The amount and statement reference have Copy buttons. One notice (`paymentNotice` in `lib/payment-entry.ts`) says where the latest payment stands on the statement page, pay page and private link; the statement page and private link also list approved payments.

**Acknowledgment** (`payments/acknowledgment.ts`, `/payments/[id]` and `/s/[token]/payments/[id]`). One approved or reversed payment with money, read for its owner or for the private link of its statement. Pending, declined and waiver-only rows are not found, and the payer's name and admin's note are never selected.

## Tests

`tests/payments.test.ts` (35), `tests/verification.test.ts` (25), `tests/email-notifications.test.ts` (the emails around each step), plus parser/apply/OCR and payment-method suites.

## Duplicate references and changed details

The database lets a transaction reference be reported **once** among non-declined payments, so the first reporter wins. To stop "report someone else's receipt first" from looking like ownership, a blocked attempt by a *different* member is recorded in the audit log and emails every active admin naming both members (once per pair), so the admin can check in their own account who really sent it. The member just sees "already reported".

Separately, when an active payment method's account holder, account number or QR changes (or a method is switched on), every other active member and admin gets an email saying *what* changed (never the new details), so a swapped account number can't go unnoticed. See [email.md](email.md).

## Known limitations

- Each step sends an email (member confirmation and admin request on submit; member result on approve, decline, record or undo). They are queued in the same transaction as the change and sent afterwards, so a mail outage never blocks a payment: see [email.md](email.md).
- An admin who is also a member could approve their own report. Approver identity is audited, so this is left as a policy choice (a six-person group with one admin); reject `payment.userId === adminId` if you want separation of duties.
- No automatic matching with bank/e-wallet data: verification is manual by design.

## Collected amounts

"Collected" is always the sum of **approved payments**, never the amounts of statements marked paid. `settlementOf` (`src/lib/settlement.ts`) works out one statement: received, still owed, waiting for a check, waived and overpaid. `settlementTotals` adds them up. `paymentSummaries` (`src/server/payments/received.ts`) supplies the approved sums. Any new screen, report or export must use these, so ₱400 accepted on a ₱500 share reads as ₱400 collected and ₱100 waived everywhere. Refunds and credits don't exist yet.
