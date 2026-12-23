# Golden contract: paste a bill, nicknames (slice 4)

Sources, cited below: **P** = `docs/plans/enhancements.md` "Slice 4" (P-A1 to A5 = Approach A steps 1 to 5, P-B = Matching, P-C1 to C6 = Review and checks, P-D = Filling in, P-E = Nicknames, P-L8 = ask ledger row 8, P-D3 = decision, P-S = States, P-As = Assumptions); **B** = enhancement brief §6.1 to §6.8, §10.2, §17; **Salo** = text printed by Salo's own `kkbText`, `recordText` and `summaryText` (made-up names).

Suite: `timeout 300 pnpm exec vitest run tests/contract/paste-and-nicknames.contract.test.ts` (exit 124 = FAIL). The id below is the prefix of each `it(...)` name; `-t "FM-15"` runs one.

Every scenario starts from a fresh in-memory database with one payment method and one admin, "Ana". Server actions and pages run in-process; only Next's edges, the session cookie reader and the mail hand-off are replaced. Awaited calls race a 15 s deadline. A "paste" runs `readBill`, `matchNames`, `checkImport`, `addGuestInlineAction`, `fillBuilder`, `buildSplitInput` (`blankIsMissing`) or `buildItemsSplitInput`, then `createBillAction`, as the panel and builder do.

"Held" means nothing is billed as it stands: the review blocks filling in, the review tick is needed, the builder waits, or the server refuses.

A scenario marked **FOLLOW-UP** states what correct would be and is written as an expected failure (`it.fails`), so the suite stays green on it until someone fixes it. When that happens the line turns red: change `it.fails` to `it`.

## Who may (`setAliasesAction`, `rememberNicknamesAction`)

| ID | Input | Expected | Side effects | Source |
|---|---|---|---|---|
| AUTH-01 | Signed out | redirect to sign-in | none | P-E, B §17 |
| AUTH-02 | Deactivated admin | redirect | none | B §17 |
| AUTH-03 | Member, on their own row | not found | none | P-E |
| AUTH-04 | Session says admin, database says member | answered or refused | none | B §17 |
| AUTH-05 | Guest | refused | none | B §17 |

## setAliasesAction (Members, "Nicknames")

| ID | Input | Expected | Side effects | Source |
|---|---|---|---|---|
| SA-01 | `"  Lisa ,Liz   Ramos  "` | ok | two trimmed rows; one audit row on the person with no nickname text | P-E |
| SA-02 | New list, then empty box | ok | list replaced, then cleared | P-S, P-E |
| SA-03 | Another's nickname in other case, accents, spacing | error naming the owner | whole save refused | P-E, P-B |
| SA-04 | Another active person's name, guest included | error naming them | none | P-E, B §10.2 |
| SA-05 | A deactivated person's nickname | refused | none | P-E ("anyone's nickname") |
| SA-06 | Guest, deactivated person | ok | saved | P-S |
| SA-07 | 10, then 11 | ok, then refused | stays 10 | P-E |
| SA-08 | 80 characters, then 81 | ok, then refused | stays | P-E |
| SA-09 | Blanks and repeats | ok | one row | P-E |
| SA-10 | Unknown, blank, huge, injected, missing id | error, no throw | none | B §17 |
| SA-11 | 20 000 nicknames | refused | none | P-E |
| SA-12 | Zero-width, BOM, soft hyphen, RTL marks, no-break space | cannot dodge a clash | stored clean; marks alone store nothing | P-L24, B §17 |
| SA-13 | Two people, same nickname, at once | exactly one wins | one row | P-E |
| SA-14 | Double press | both ok | one row | P-E |
| SA-15 | Erase, then use the nickname elsewhere | erased person gets no new ones | rows deleted, free to reuse, audit holds no text | P-E |

## rememberNicknamesAction (paste panel)

| ID | Input | Expected | Side effects | Source |
|---|---|---|---|---|
| RN-01 | Two pairs | one result each, in order | added beside existing; audit holds no text | P-D, P-E |
| RN-02 | Same pair again | ok | one row | P-E |
| RN-03 | Clash with a nickname, a name, and a good one | two refused, "it belongs to Liza Ramos." | only the good one saved | P-D |
| RN-04 | 10th and 11th | 11th refused with a line | 10 rows | P-D, P-E |
| RN-05 | null, string, object, wrong types, 51 pairs | `error` set, no throw | none | B §17 |
| RN-06 | Unknown id, `Host`, blank, 81 characters, erased person | skipped | none | P-D, P-E |
| RN-07 | Same nickname for two people, at once or in one batch | exactly one | one row | P-E |
| RN-08 | Zero-width and RTL variants of a clash | refused | none | P-L24 |
| RN-09 | `Host`, `(2)`, `(left)`, repeated name, left-out row | never offered to remember | none | P-D |

## Page data (New ambag, Members, member and private-link pages)

| ID | Input | Expected | Source |
|---|---|---|---|
| PD-01 | `listParticipants` | nicknames for active people only | P-B |
| PD-02 | New ambag as admin | nicknames, and ambags that are not cancelled with title, total, amounts | P-C5 |
| PD-03 | New ambag, Members as member, guest, signed out | refused | B §17 |
| PD-04 | Dashboard, statements, statement, pay, payments, settings, private link | no nickname, no ambag they are not in | B §17 |

## Paste to issued amounts: Salo

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| SL-01 | Finished texts (plain, no service, free-text adjustments, full record, receipt differs), as copied, collapsed spaces, CRLF | each friend billed exactly the amount after the last `=`, total equal, own share not billed, no payment rows, name "Agave · Dec 17" | P-L4, L5, L6, L17 |
| SL-02 | Receipt differs | shown, blocks nothing | P-A2 |
| SL-03 | Adjustment labels containing `₱`, `=`, digits, `·`, "Total" | no extra people or charge | P-L15 |
| SL-04 | Names with `=`, `·`, `:`, emoji, "Total", "Paid", "(vip)", two "Ana"; title with `₱` and `·` | every person and amount | P-A2 |
| SL-05 | Name starting with `₱` | right or held | P-A2 |
| SL-06 | People named Total, Discount, Tip, VAT, Orders | right or held | P-L15 |
| SL-07 | "Gio (left)" | matched as Gio and billed | P-A2, P-B |
| SL-08 | 20 people, four-figure amounts | exact | P-L17 |
| SL-09 | Chat preamble, "Send to GCash 0917..." | exact | B §6.4, P-A4 |
| SL-10 | "Made with Salo" line missing | exact | P-A4 |
| SL-11 | So far, no prices, shared dish unbilled, no service, unsplit service, unassigned or flagged adjustment, pending change, paid so far; also collapsed | flagged with Salo's words, total blank, held; never ₱0 | P-L7, B §6.3 |
| SL-12 | "no prices yet", then a total typed | "Enter the amount for Liza."; a typed 0 is fine | P-D |
| SL-13 | Partial copy or chat list with "so far", "Service charge not split", "Not yet settled" and no Salo marker line | held or tick | B §6.3 |
| SL-14 | Waiter ticket | refused: "This is an order for the waiter. Copy the KKB summary instead." | P-A2 |
| SL-15 | Order-only summary, also collapsed | By items, blank prices, right eaters, "Not assigned" to nobody, held | P-A2, P-L8 |
| SL-16 | Text with payments, without | must choose; neither picked | P-L18, P-C |
| SL-17 | Full shares | everyone in full, statements UNPAID, no payment rows | P-L19 |
| SL-18 | Only what's left (paid, partial, overpaid, needs fixing) | balances, own share full, total less what was left out, no payment rows | P-D |
| SL-19 | Balance unknown | blank, person stays, total blank | P-D |
| SL-20 | Payment rows for tricky names | each balance with its owner | P-A2 |

## Paste to issued amounts: tables, CSV, JSON, chat

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| FM-01 | Lists, Markdown tables (with and without Total column, total row, paragraphs, Subtotal, discount, Final amount), CSV (quoted, tabs, no header, Amount beside service), JSON (list, object, name to amount, code fence), Messenger, `a + b = c`, summary lines, title with a year | exactly the amounts, total ₱2,369.19 | P-L2, A1, A3, A4, B §6.4 |
| FM-02 | ChatGPT example, 8 people | each amount and ₱4,629.46 | B §6.4 |
| FM-03 | Service or discount line without the final amounts, centavo off, two totals, missing, negative, 3 decimals, `50,50`, other currency, unquoted thousands, JSON bad values, "TBD" | held | P-C2 to C4, P-A1, A3, B §6.6 |
| FM-04 | Total, Subtotal, Service, VAT, Tax, Tip, Delivery, Discount lines | never people | P-A4, L15 |
| FM-05 | GCash numbers, dates, times | never amounts | P-A4 |
| FM-06 | `Ana 586.82`, `Liza 500` | both read | P-A4, P-As |
| FM-07 | Paid and balance columns | choice offered, balances billed, no payment rows | P-L18, L19, P-A3 |
| FM-08 | Amount due beside Total | it is the balance | P-A3 |
| FM-09 | Remaining, with a total that does not add up | still held | P-D |
| FM-10 | Date forms, long name, no title | "Agave · Dec 17"; 80 cut keeping date; name left alone | P-A, D1 |
| FM-11 | `__proto__`, `constructor` keys | no pollution, no invented amounts | B §17 |
| FM-12 | Script tags, formulas, RTL, zero-width | plain clean text, still matches | P-L24 |
| FM-13 | 20 000 characters, 50 people, 60 dishes, and one over each; empty | "too-long" or "nothing-found" | P-A5 |
| FM-14 | Hostile 20 000-character inputs, deep JSON, 5 MB | each under 1 s, no throw | B §17 |
| FM-15 | **B1.** Markdown table, bold total row ₱330, shares ₱300 | held | B §6.6, P-C2, P-L13 |
| FM-16 | **B1.** Bold total row | read as the total | B §6.4, P-A3 |
| FM-17 | **B1.** Bold final-amount column | read | B §6.4, P-A3 |
| FM-18 | **B1.** Bold Paid cell, "only what's left" | ₱50 and ₱300 | P-A3, P-D |
| FM-19 | Headerless CSV with one unquoted `12,345` | everyone billed or nobody | P-A3 |
| FM-20 | Columns "Service Fee" and "Total Due", no total row | final amount or held | B §6.2, §6.4 |
| FM-21 | **F4.** "JD: ₱200 (paid)" in a chat list | admin chooses full or what's left | B §6.6 |
| FM-22 | **F5.** Per-person block with Food, Service, Total lines | one person per block, billed their total | B §6.4 |

## Matching and review

| ID | Input | Expected | Source |
|---|---|---|---|
| MT-01 | Full name or nickname; case, accents, spaces | matched | P-B |
| MT-02 | First name, surname, typo | suggested only | P-B, L11 |
| MT-03 | Full name that is another's first name | suggested only | P-B |
| MT-04 | Two people fit; two letters off a short name | nobody | P-B |
| MT-05 | `(2)`, `(3)`; deactivated | never matched by itself | P-B |
| MT-06 | Nickname later collides with a rename or new guest | stops matching | P-L23 |
| MT-07 | Nickname equal to a reactivated person's name | not matched | P-L23 |
| RV-01 | No choice; one person twice; two same-named guests | blocked | P-C1 |
| RV-02 | Leave someone out | text's total kept, gap named, held | P-C2 |
| RV-03 | Admin not in the text | "You're not in this bill, so your share is ₱0." | P-C6 |
| RV-04 | Same bill again | warning with link, not a block | P-C5 |
| RV-05 | Same amounts other name; same name and total; neither; cancelled | warn, warn, none, none | P-C5 |
| RV-06 | Remaining-balance bill pasted again | warns | P-C5 |
| RV-07 | Shares before service | called out, nothing added | P-C4 |

## createBillAction behind the paste

| ID | Input | Expected and side effects | Source |
|---|---|---|---|
| CB-01 | Member, signed out, stale admin session | refused; no bill | B §17 |
| CB-02 | Same form twice | one bill, one set of statements | B §17 |
| CB-03 | Bad sum, negative, fraction, string, null, duplicate, unknown or deactivated person, empty, bad JSON | refused; no rows, no mail | B §17, P-L24 |
| CB-04 | Read, review, fill in | no bill, statement or email | P-L21, B §6.8 |

## Not covered here

The panel and builder screens (the review tick gating Create, "Adding friends…", a failed guest add, "Look again", "Start over", the "replaced" warning) are browser behaviour: see `e2e/happy-path.spec.ts`.
