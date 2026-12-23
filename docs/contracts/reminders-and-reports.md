# Golden contract: reminders, messages, acknowledgment, payment form (slice 3)

Sources, cited below: **P** = `docs/plans/enhancements.md` "Slice 3" (P-A3 = Approach A step 3, P-B1, P-C4 = Screens step 4, P-L8 = ask ledger row 8, P-D2 = decision, P-As = Assumptions, P-S = States, P-U = Unit tests under "Done when"); **B** = enhancement brief §4.6, §12.3, §13, §14, §17; **Pay** = `docs/payments.md`; **Mail** = `docs/email.md`.

Suite: `timeout 300 pnpm exec vitest run tests/contract/reminders-and-reports.contract.test.ts` (exit 124 = FAIL). The id below is the prefix of each `it(...)` name; `-t "SB-04"` runs one.

Every scenario starts from a fresh in-memory database and a faked clock (2026-12-23 14:10 Manila). Server actions, pages, the daily job and the queue worker run in-process; only Next's edges, the session cookie reader and the SMTP hand-off are replaced. Awaited calls race a 15 s deadline.

"Nothing written" means no change to statements, payments, email queue, audit log or users.

## Every admin action (`AUTH-<action>`)

`remindPersonAction`, `remindBillAction`, `remindOverdueAction`, `markMessagedAction`, `remindStatementAction`, `addGuestEmailAction`, `resendEmailAction`.

| Input | Expected and side effects | Source |
|---|---|---|
| Signed out; deactivated admin | redirect to sign-in; nothing written | B §17, P-A4 |
| Member | not found; nothing written | B §17 |
| Cookie says admin, database says member (not asserted for resend) | nothing written | B §17, P-A4 |
| Admin | takes effect | P-A4 |

## remindPersonAction

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| RP-01 | Two owed statements | one `REMINDER`, ids only in the row; "Still to pay on Ambagan"; one `/dashboard` link; `lastEmailedAt` set only once sent; one audit per statement; nobody else's | P-A3, P-A4 |
| RP-02 | Again after it was sent | "Emailed in the last 24 hours. You can send again after Dec 24, 2:10 PM."; nothing written | P-A4, P-D2 |
| RP-03 | Again while queued | "An email is already on its way."; nothing written | P-A4 |
| RP-04 | 23:59 and 24:01 after | refused; sent | P-D2, P-U |
| RP-05 | One bill waiting, one new | one email listing both | P-D2, P-A4 |
| RP-06 | Every statement waiting or on its way | nothing written | P-A4 |
| RP-07 | Paid, waiting, cancelled beside an owed one; then nothing owed | left out; nothing sent | P-L10, B §13.2 |
| RP-08 | No email, deactivated, unknown, blank, huge, injected, missing id | nothing written | P-L12, P-A4 |
| RP-09 | Two presses at once | one email | P-U |

## remindStatementAction (ambag card "Email reminder")

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| SR-01 | Never emailed, not overdue | "ambag is ready" type, own link only, none stored; dated when sent; audit | P-A4 |
| SR-02 | Overdue | overdue wording | P-A4 |
| SR-03 | Emailed before, not overdue | `REMINDER`, one line | P-A4 |
| SR-04 | 23:59 / 24:01; another bill | refused / sent; not blocked | P-D2 |
| SR-05 | Double press, at once and in turn | one email, one audit | P-A4, P-U |
| SR-06 | Paid, waiting, cancelled, deactivated, no email, unknown id | nothing written, never "Emailed to" | P-A4, P B5 |
| SR-07 | Send fails for good | no `lastEmailedAt`; can press again | P-A2, P-U |

## remindBillAction and remindOverdueAction

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| RB-01 | Mixed bill: sendable, waiting, no email, deactivated, settled | "Emailed 2. Skipped 3: ..." with the reasons; settled not counted | P-A4 |
| RB-02 | Person also owes elsewhere | only this ambag's line | P-A4 |
| RB-03 | Double press | one email each | P-A4 |
| RB-04 | Unknown, blank, huge, cancelled bill | nothing written | P-A4 |
| RO-01 | Overdue and not | only people with something overdue; all they owe, overdue first; count message | P-A4, B §13.1 |
| RO-02 | Double press | one each | P-A4 |
| RO-03 | Nobody overdue | nothing written | P-A4 |

## markMessagedAction

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| MM-01 | Ids of a combined message | all get `lastMessagedAt`; no email date, no mail | P-A7, P-D1 |
| MM-02 | Paid, waiting, cancelled | not marked | P-A7 |
| MM-03 | Then an email | not blocked | P-A7 |
| MM-04 | null, string, object, non-strings, `""`, 501, 200 000 ids | `{ok:false}`, no throw, nothing written | B §17 |
| MM-05 | Unknown and injected ids | ignored | B §17 |
| MM-06 | Member with other people's ids | not found; nothing marked | B §17 |

## addGuestEmailAction and address changes

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| GE-01 | Email-less guest | saved; own link emailed at once | P-A5 |
| GE-02 | Corrected while a row is queued | new address emailed at once; old row SKIPPED | P-A5, P B3 |
| GE-03 | Corrected within 24 h of a send | not made to wait | P-A5 |
| GE-04 | Address changes with new-statement, combined, confirmation mail queued | nothing to the old address; no date | P-A5, Mail |
| GE-05 | Same address again while queued | one email | P-A4 |
| GE-06 | Member, invalid, header injection, taken, huge | refused; nothing written | B §17 |
| GE-07 | Paid and open statements | open dates cleared, settled kept | P-A5 |

## Queue delivery of REMINDER, and resend

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| QD-01 | Two guests | each only their own links, HTML and text; none stored | P-A3, B §13.3 |
| QD-02 | Money approved between queue and send | line dropped, live balance, only listed ones dated | P-A2, P-A3 |
| QD-03/04 | All settled or reported | SKIPPED; no date | P-A3, P-L10 |
| QD-05 | Deactivated, erased | SKIPPED; no throw | P-A3 |
| QD-06 | Fails then retries | no date until accepted; "on its way" meanwhile | P-A2, P-A4 |
| QD-07 | Overdue and not; markup in title | "was due" / "due"; escaped | P-A3, B §17 |
| QD-08 | New-statement vs confirmation | only asking mail dates | P-As |
| RS-01 | Resend after link replaced | ignores wait; current link | P-As, P-A3 |
| RS-02 | Resend after corrected address | new address only | P-A5 |
| RS-03 | Resend when settled | no reminder | P-A3 |
| RS-04 | Unknown id, still queued | refused | Mail |

## Daily job grouping

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| DJ-01 | One due | single, as before | P-A6 |
| DJ-02 | Several due, two people | one `REMINDER` each, own lines and links | P-D3, P-A6 |
| DJ-03/04 | Run twice; one paid between | no repeat | P-A6 |
| DJ-05/06 | One more falls due after a single / combined | only the new one | P-A6 |
| DJ-07/12 | Two more after a combined; three rounds | each reminded once, none lost | P-A6, P-As, P-L11 |
| DJ-08 | Across Manila midnight; across UTC midnight | new day; same day | P-A6 |
| DJ-09 | Manual first, then job, then manual | job ignores the wait; manual waits | P-As |
| DJ-10 | Days around due | tomorrow, today, 1, 8 late only | P "Today", P-L11 |
| DJ-11 | Waiting, paid, deactivated, no email | left out; new-statement mail separate | P-A6, P-L12 |

## Past due, before the daily job marks it overdue

| ID | Input | Expected | Source |
|---|---|---|---|
| OD-01/02 | Card and person reminder | really delivered | P-A4 |
| OD-03 | "Email everyone overdue (n)" | emails n | P-L6, P-S |
| OD-04 | Combined | "was due" | P-A3 |

## listWhoStillOwes, Statements page, ambag page

| ID | Input | Expected | Source |
|---|---|---|---|
| WS-01 | Every status; deactivated; email-less | unpaid and overdue only; totals, counts, overdue first; dates and on-the-way flag | P-C2, P-S |
| WS-02/03 | Nobody owes; nobody overdue; deactivated | hidden; no bulk button; "Deactivated", no buttons | P-S |
| WS-04 | Email-less guest | Copy, no Email reminder | P mockup M2 |
| WS-05, CA-04 | Signed out, member | sign-in, not found | B §17 |
| CA-01 | Three owe, then one | button with count; none | P-S |
| CA-02 | Queued, then sent and copied | "Email on its way"; "Emailed Dec 23", "Message copied Dec 23"; never "Reminded" | P-S, P-D1 |
| CA-03 | Email-less guest | "Add their email", message, no Email reminder | P-S |

## shareMessage

| ID | Input | Expected | Source |
|---|---|---|---|
| SM-01..03 | Unpaid, edited, partly paid, overdue, overdue partly | the exact P-B1 strings | P-B1 |
| SM-04/05 | Overpaid; part waived | money received, never the share | P-B1 |
| SM-06 | Waiting, cancelled | no message | P-B1 |
| SM-07 | Several people on one ambag | own name, amount, link only | B §13.3 |
| SM-08/09 | Several owed, member / guest | total, overdue first; one `/dashboard` link / own link per line | P-B1 |
| SM-10 | One monthly share | "your Spotify December 2026 share", `/statements/<id>` | P-B1 |
| SM-11 | Control characters in names | none in subject or message | B §17 |

## getAcknowledgment, getSharedAcknowledgment, both pages

| ID | Input | Expected | Source |
|---|---|---|---|
| AK-01 | Approved report | seven items, title, not-a-receipt line, Print | B §12.3, P-C4 |
| AK-02 | Shared text | seven items and disclaimer, no link | P-As |
| AK-03 | Recorded without date, method, reference | "Not specified"; no Reference row | P-C4 |
| AK-04 | Corrected on approval; waiver | approved amount; overpaid and waived lines | P-C4 |
| AK-05 | Payer name, admin note | never shown | P-C4 |
| AK-06/07 | Pending, declined, waiver-only | not found | P-C4 |
| AK-08 | Reversed | opens, "Reversed", no share text | P-C4 |
| AK-09 | Another's, another statement's, hostile ids, signed out | not found; sign-in | P-C4, B §17 |
| AK-10 | Forged, replaced, deactivated link | not found | B §17 |

## Private link validity

| ID | Input | Expected | Source |
|---|---|---|---|
| LK-01 | Unpaid, overdue, under verification, long past due | valid | P-A9, P-D6 |
| LK-02..05 | Paid early or late, waived, cancelled | 90 days from the later of due date and settlement or cancellation | P-A9 |
| LK-06 | Replaced | dead at once | P-D6 |
| LK-07 | Undone long after | valid again | P-A9 |
| LK-08 | Reminder for an old debt | link works, report goes through | P B4 |

## submitPaymentAction and submitSharedPaymentAction (submission id)

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| SB-01 | Same report again | success; nothing written | P-A8, Pay |
| SB-02 | Changed amount, reference, destination, date, "Paid using" or note | "Your first report already arrived. Check History."; nothing written | P-A8 |
| SB-03 | Private link, same / changed | success / "Reload this page." | P-A8 |
| SB-04 | Same report, declined since | refused; nothing written | P-A8, Pay |
| SB-05 | Same report, reversed since | refused; nothing written | P-A8, Pay |
| SB-06 | Admin corrected the amount | original replays; corrected figure refused | P-A8, P-U |
| SB-07 | Other user, statement, link, admin-recorded id | refused; nothing written | P-A8 |
| SB-08 | Malformed id | refused; nothing written | P-A8 |
| SB-09 | No id | reports once | P-A8 |
| SB-10 | Twice at once | one payment, both success | B §14.4 |
| SB-11 | Refused, then fixed, same id | accepted | P-A8 |
| SB-12 | Method switched off and ambag edited since | success | P-A8 |
| SB-13 | Signed out | sign-in; nothing written | B §17 |

## Not specified by the sources

- Exactly 24 h 0 m after a send: allowed or refused?
- Same id with a changed date, "Paid using" or note: P-A8 compares only amount, reference and destination, so it is "success" and the change is dropped. Intended?
- Same reference typed with other spacing on a replay: same or different?
- Bulk wording when nothing is sent, and the reason phrases besides "emailed in the last 24 hours" and "has no email".
- One `markMessagedAction` call naming several people's statements: accept or refuse?
