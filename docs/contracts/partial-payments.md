# Golden contract: Mark as paid, partial payments, waivers, reversal

Sources, cited below: **P** = `docs/plans/enhancements.md` "Slice 2" (P-A5 = Approach A step 5, P-L8 = ask ledger row 8, P-D2 = decision, P-As = Assumptions, P-S = States); **B** = enhancement brief §4 and §7; **Pay** = `docs/payments.md`; **Bill** = `docs/billing.md`; **Mail** = `docs/email.md`.

Suite: `timeout 300 pnpm vitest run tests/contract/partial-payments.contract.test.ts` (exit 124 = FAIL). The id below is the prefix of each `it(...)` name; `-t "REC-15"` runs one.

Every scenario starts from a fresh in-memory database and a faked clock (2026-12-23 12:00 Manila): one ambag of PHP 300.00 each for Ana, Ben, Gus (guest, no email), Ged (guest with email) and Dee. Server actions run in-process with the real `requireAdmin` / `requireUser`; only Next's redirect/headers/cache and the session cookie reader are replaced. Awaited calls race a 15 s deadline.

After **every** scenario, for every statement: `outstanding = max(0, amount - approved received - approved waived)`; a pending report means `UNDER_VERIFICATION`; 0 owed means `PAID`; otherwise `UNPAID`/`OVERDUE`; a cancelled statement owes 0 and carries no approved row.

"Refused" means `{ error }` (or a redirect / 404 for the caller checks) with no row, balance, audit or email written.

## recordPaymentAction

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| REC-01 | Full balance, all details blank | `{}`; one APPROVED row, `source=ADMIN`, method/app/reference/date/payer/note null; PAID, 0 owed; audit by admin with balance; one `PAYMENT_APPROVED` | P-A5, B 4.3-4.4 |
| REC-02 | 100 (rest owed), then 200 | 200 owed then PAID; first email "₱200.00 is still due"; two rows, two emails | P-A10, B 7.1 |
| REC-03 | Part payment after the due day | OVERDUE with the rest owed | P-A3 |
| REC-04 | 100, waive the rest, reason | received 100, `waived_minor` 200, PAID; email "remaining ₱200.00 was waived"; totals never count the waiver as received | P-A2, B 7.2 |
| REC-05 | 350 on 300 | refused without a reason; with one: 350 recorded, PAID, overpaid 50 | P-A4, P-L10 |
| REC-06 | Less than owed, `rest` empty or junk | refused | P-L10 |
| REC-07 | Reason of 0, 2, 3, 200, 201 characters | 3..200 accepted only | P-A4, Pay |
| REC-08 | Blank, zero, negative, NaN, words, `1e3`, 3 decimals, huge, SQL/HTML | refused | P mockups (Panel), Pay |
| REC-09 | 1,000,000.01 | refused | Pay (amount limit) |
| REC-10 | `expectedOutstandingMinor` stale or garbage | refused | P-A5 |
| REC-11/12 | Same id twice, full and partial | success, nothing new written | P-A5 |
| REC-13 | Same id: other amount, other statement, after undo | refused | P-A5 |
| REC-14 | Blank or 5000-character id | refused | P-A5 |
| REC-15 | Two ids, same balance, in turn and in parallel | exactly one row; second refused as stale | P-L8, B 4.5 |
| REC-16 | Report waiting; PAID; CANCELLED; unknown statement | refused | P-L11, Pay |
| REC-17 | Ambag being edited; after lock expiry | refused; then accepted | P-A5 |
| REC-18 | Method `""`, `CASH`, saved id, unknown | null/null; app "Cash"; destination id; refused. History lists all, including no method | P-A5, P-As, P "Today" table |
| REC-19 | Reference blank; duplicate in another spelling; no letters/digits; 65 characters; reuse after undo | blank stored null; duplicates refused; free after undo | P-A1, P-A5, Pay |
| REC-20 | Reference of a pending report; after decline | refused; then accepted | Pay |
| REC-21 | Member reports a reference recorded for someone else | refused; `ADMIN_DUPLICATE_ATTEMPT` saying it was recorded | Mail |
| REC-22 | Date blank, past (incl. 2020), impossible, wrong format | unknown stays null; that Manila day; refused | P-A5, P-As |
| REC-23/24 | 00:30 and 23:59 Manila | "today" is the Manila day; tomorrow refused | P-A5, Bill |
| REC-25 | Payer and note; over 80 / 300 characters | stored; never in history, share view or email; over-long refused | P-As |
| REC-26 | Script/SQL strings | stored literally, escaped in email, tables intact | Mail (Templates) |
| REC-27 | Guest without email; deactivated member | recorded, no email queued | P-As, Mail |
| REC-28 | Erased member | payer cleared by erasure; still recordable and undoable; no email | P-A11 |
| REC-29 | Share changed by an edit after the form opened | refused | P-A5 |

## waiveRestAction

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| WAI-01 | After a part payment | row amount 0, waived = rest, ADMIN; PAID; audit; **no** email | P-A2, P-As |
| WAI-02 | Nothing received, or only undone payments | refused | P-A6 |
| WAI-03 | Bad reason, stale balance, blank id, unknown statement, lock, report waiting | refused | P-A6 |
| WAI-04/05 | Same id twice; other statement; second id; a payment's id | one waiver; the rest refused | P-A6 |
| WAI-06 | After a member's approved part payment | waives exactly what is left | P-A2 |

## reversePaymentAction

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| REV-01 | Undo exact | row kept, only status/`reversed_*`/reason change; balance back; audit with balance; `PAYMENT_REVERSED` with reason and balance; queued confirmation skipped; history "Reversed" | P-A7, B 4.7, 7.3, Mail |
| REV-02 | Undo twice | success, nothing new | P-A7 |
| REV-03 | Undo after the due day | OVERDUE | P-A3 |
| REV-04 | Reason 0/2/3/300/301; unknown, PENDING, DECLINED | 3..300; others refused | P-A7 |
| REV-05/06 | Report waiting; ambag being edited (lock set in the database, since money blocks claiming it) | refused | P-A7 |
| REV-07 | Undo a waiver only | rest owed again; `PAYMENT_REVERSED` says the waiver was undone, with reason and balance | Pay, P-As |
| REV-08/09 | Payments A, B and waiver W, every undo order | last real payment refused while W stands ("waiver"); afterwards full balance; pay again works | P-A7 |
| REV-10 | Waive-at-payment and overpaid rows, both undo orders | waiver/excess goes with its row | P-A2, P-A3 |
| REV-11 | Undo a member's approved report | reference reusable, member reports again | P-A1, P-A7 |
| REV-12 | Approve or decline a reversed row | refused | Pay |

## approvePaymentAction

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| APP-01 | No `amount` | as reported; PAID; audit; email | P-A4 |
| APP-02 | Reported less, no choice / OWED | refused / rest owed, no reason needed, "still due" email | P-A4, Pay |
| APP-03 | Corrected below, OWED | amount = corrected, `reported_minor` = reported; audit has both | P-A4, P-L17 |
| APP-04/05 | Waive or overpay | reason 3..200 required | P-A4 |
| APP-06 | Malformed amount | refused | Pay |
| APP-07 | Approve twice; again with another amount | success; nothing changes | Pay |
| APP-08 | Unknown or declined | refused | Pay |
| APP-09/10 | Report on a partly paid statement (member, guest) | compared with what is left, not the share | P-A3, B 7.1 |

## declinePaymentAction

| ID | Input | Expected | Source |
|---|---|---|---|
| DEC-01 | Report on a partly paid statement | DECLINED, balance unchanged, reopened, email | P-A3, Pay |
| DEC-02 | Recorded or reversed row | refused | Pay |
| DEC-03 | Same reference after decline | accepted | Pay |

## Callers of the five actions above (AUTH)

Signed out, member, guest session, deactivated admin, session-says-admin but row deactivated, session-says-admin but row is a member: all refused, nothing written. Source: P-L21, B 4.8.

## Existing actions once money arrived (cancel statement, cancel ambag, edit ambag, claim edit lock, remove late fee)

| ID | Input | Expected | Source |
|---|---|---|---|
| GRD (4 shapes) | part paid, paid, paid with waiver, member part approved | all refused, nothing changes; after undo all succeed | P-A8, Pay, Bill |
| GRD messages / report waiting | | says someone has paid; still refused | P-S |
| GRD title-only edit | money on the ambag | refused | Pay ("its ambag can't be edited") |
| GRD removed and re-added | after undo | cancelled, then owes the full share | Bill |
| GRD other person | no money on that statement | cancellable | P-A8 |
| GRD late fee | money / after undo | kept / removable | P-A8 |

## Member and guest submit actions (SUB)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| SUB-01 | Report the rest after a part payment | PENDING, balance untouched, admin mail shows ₱200.00 | P-S, Pay |
| SUB-02 | Report after an undo, same reference | accepted (member and guest link); Verify says the reference was on an undone payment | P-A1 |
| SUB-03 | Statement settled by the admin | refused | Pay |
| SUB-04 | Guest link | PAID with no report; after undo, reversed with the reason | P-S |

## Late fees, views, queued mail, migration, sequence

| ID | Scenario | Expected | Source |
|---|---|---|---|
| LATE-01 | Part payment | keeps counting | P-D2 |
| LATE-02/03 | Dated / undated admin payment | ends on the given day / recorded day | P-A9 |
| LATE-04/05 | Several rows; waiver | latest effective date; day of the waiver | P-A9 |
| LATE-06..08, 12 | Undone rows, overlaps, back-dated then undone at once | only days the statement read Paid are excluded, once | P-A9 |
| LATE-09, 13, 14 | Back-dated payment after the job counted, then daily job or manual generate | carried fee matches the dated payment | P-A9, Bill |
| LATE-10/11 | Fee already carried; report waiting for the rest | stays; count stops | P-A9, Bill |
| VIEW-01..03 | Totals, verify card, dashboard, history, verify history | waiting at most the balance; waiver never received; never "You reported" for admin rows; method-less rows listed; undo sorts to top | P-S, P-B7 |
| VIEW-04 | Erasure | no payer name or note left anywhere | P-A11 |
| VIEW-05 | Waiver id replayed after undo | refused | P-A5, P-A6 |
| REM-01..05 | Queued reminders and "Email request" | stale ones skipped; partly paid says "₱200.00 left of ₱300.00"; reminders resume after undo | P-A10, Mail |
| MIG-01/02 | Upgrade from migration 7, then undo an old waived payment | rows unchanged, only the old waiver backfilled, 5 indexes, foreign keys clean; undo restores the full amount | P-A1 |
| SEQ-01 | 40 statements x 40 random record/waive/undo/report/approve/decline | each accepted or refused as the rules say; no row disappears or changes unexpectedly; balance formula holds after every step | P "Done when" |

## Where sources disagree

- Pay says approving an already approved payment "returns success with no change". With a *different* corrected amount the action answers "already decided" instead. Nothing is written either way, so APP-07 asserts only that nothing changes.

## Not covered

Screens (panel, pills, "Review payment" anchor, copied message), backup and restore, and races between separate server processes. Whether a switched-off payment method may be picked when recording is not specified, so it is not asserted.
