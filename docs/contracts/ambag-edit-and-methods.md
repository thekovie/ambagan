# Golden contract: ambag edit, edit lock, allowed payment methods

Source of truth: `docs/plans/app-feel-and-ambag-editing.md` Slice 1 (cited "Approach N" = numbered item, "States", "Assumptions", "D3/D4/D7"), not the implementation.
Suite: `timeout 300 pnpm vitest run tests/contract/ambag-edit-methods.contract.test.ts` (exit 124 = FAIL). Each scenario id below is the prefix of its `it(...)` name; `-t "S-11"` runs one.
Tiers: domain functions on `createTestDb()` with an injected `now`; the two edit-status GETs, the share and member QR GETs and the edit server actions run in-process with only Next's headers/redirect/cache/auth-session replaced. Async calls race a 15 s deadline whose error names the scenario.

## updateBill / updateBillAction (U-xx, A-xx)

| ID | Scenario | Expected (side effects) | Source |
|---|---|---|---|
| U-01 | Change total | statements' amount/outstanding updated, `bill.revision` 0->1, audit row | Approach 2 |
| U-02 | A payment already reported | `PAYMENT_ARRIVED` naming the person; no statement/revision/email change | Approach 2, States |
| U-03 | A statement PAID | same refusal | Approach 2 (`CANCELLABLE`) |
| U-04 | Cancelled statement present | does not block | Approach 2 |
| U-05 | Cancelled bill | `BILL_CANCELLED` | Approach 2 |
| U-06 | Unknown bill / member / deactivated admin | `NOT_FOUND` / `FORBIDDEN`; no change | Approach 2 |
| U-07 | Remove a person | statement CANCELLED, reason "Removed from this ambag"; removed person not emailed | Approach 2, Assumptions |
| U-08 | Add a person | statement inserted; `SOA_GENERATED` email | Approach 2, Assumptions |
| U-09 | Re-add a removed person | same row (id, reference, link) reactivated, cancel fields cleared, new-ambag email | Approach 2 |
| U-10 | Wrong `expectedRevision` | `STALE_REVISION`; nothing changes | Approach 2 |
| U-11 | Same submission twice | second is ok; no second bump, no second email | Approach 2 |
| U-12 | Past due date | unchanged accepted; newly chosen past `DUE_IN_PAST`; future fine | Approach 2 |
| U-13 | Due date moved later | OVERDUE -> UNPAID, `BILL_UPDATED` emailed; title-only keeps OVERDUE | Approach 2 |
| U-14 | Who gets "ambag updated" | only people whose share or due date changed (none for title-only) | D7, Assumptions |
| U-15 | Email content | attached to statement, new share, link to the statement | Approach 2 (D7) |
| U-16 | Guest with placeholder email | never emailed (add, change, remove, re-add) | Approach 2 |
| U-17 | Title-only edit | odd centavos stay where they were | Approach 2, Reuse |
| U-18 | Bad fields | blank/long title, long note, bad dates, unknown person, nobody to collect, bad split refused; nothing written | Approach 2 |
| U-19 | Deactivated person | newly added refused; existing stays | Approach 2 |
| U-20 | Race order | edit first -> old payment `STATEMENT_CHANGED`; payment first -> edit `PAYMENT_ARRIVED` | Approach 3 last lines |
| U-21 | Lock interplay | own save clears lock; other admin's live lock `LOCKED_BY_OTHER`; expired ok | Approach 2/3 |
| U-22 | Own lock expired while hidden | save still works | Approach 3 |
| A-01..A-07 | `updateBillAction` | success -> redirect `/admin/ambag/<id>?updated=1`; non-admin rejected; `PAYMENT_ARRIVED` -> "Ana just reported a payment, so this can't be changed now."; stale/blank/NaN revision never overwrites; bad JSON/unknown bill/blank title -> `{error}` not a throw; zero methods -> error, subset stored | Approach 1, 2 |

## Edit lock: claimEditLock / releaseEditLock and actions (L-xx, A-08/09)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| L-01 | Claim | `editing_by`=admin, `editing_until`=now+5 min, returns revision | Approach 3, Assumptions |
| L-02 | Heartbeat | same call extends expiry; returns current revision | Approach 3 |
| L-03 | Other admin | `LOCKED_BY_OTHER` with holder name; free after expiry | Assumptions |
| L-04 | Payment exists | `PAYMENT_ARRIVED`, no lock taken | Approach 3 |
| L-05 | Release | holder clears; others no-op; harmless when none | Approach 3 |
| L-06 | Non-admin/unknown/cancelled | `FORBIDDEN`/`NOT_FOUND`/`BILL_CANCELLED`, no lock | Approach 3 |
| A-08/A-09 | Server actions | ok+revision; message naming holder / payer; non-admin rejected; release frees | Approach 3 |

## submitPayment (S-xx)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| S-01 | Live lock | `BEING_EDITED` for member and for an admin paying own share; no row | Approach 3 |
| S-02 | Expired / released lock | allowed | Approach 3 |
| S-03 | Stale `expectedRevision` | `STATEMENT_CHANGED` with fresh `outstandingMinor` and `revision`; no row | Approach 3 |
| S-04 | Missing/null `expectedRevision` | no check | Approach 3 |
| S-05 | Check order | NOT_FOUND, NOT_PAYABLE, BEING_EDITED, STATEMENT_CHANGED, destination | Approach 3 |
| S-06 | Destination | not in bill list / inactive / unknown / empty -> `INVALID_DESTINATION` | Approach 4 |
| S-07 | NULL list | every active accepted, inactive refused | Approach 4 |
| S-08 | Ambag statement | bill's list, never the ONE_OFF plan's | Approach 4 |
| S-09 | Monthly statement | plan's list; lock/revision never apply | Approach 3, 4 |
| S-10/S-11 | `parsePaymentFormData` | integer kept; blank/garbage/**absent** field = no check | Approach 3 ("expectedRevision added to parsePaymentFormData"; "missing -> no check") |

## Allowed methods (M-xx)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| M-01 | NULL list | all active by `sortOrder`, later additions included | Approach 4, Assumptions |
| M-02 | All ticked | stored NULL (bill create/update); subset fixed | Assumptions |
| M-03 | Update without list | unchanged | Approach 2 |
| M-04 | Inactive/deleted ids | ignored; may leave none | Approach 4, Assumptions |
| M-05 | Zero active ticked | bill create/update `NO_METHOD`, nothing written | Approach 4 |
| M-06 | No active methods exist, list omitted | create refused | Approach 4 ("both save paths require >=1 active method") |
| M-07 | Ghost/inactive ids in subset | dropped | Approach 4 |
| M-08..M-10 | Plans | create/update: omitted / all ticked / subset / zero (`NO_METHOD`); ONE_OFF plan not editable and list stays NULL; monthly statements follow plan changes | Approach 4 |
| M-11 | Past payment to now-inactive method | still readable | Assumptions |

## GET /api/statements/[id]/edit-status and GET /api/s/[token]/edit-status (R-xx)

Body exactly `{locked, by, revision, amountMinor}`, header `Cache-Control: private, no-store` (Approach 3).

| ID | Scenario | Expected |
|---|---|---|
| R-01 | Signed out | 401, no data, no-store |
| R-02 | Owner | 200 + exact keys |
| R-03 | Other user's / nonexistent / non-owner admin | 404, identical body (no leak) |
| R-04 | Live lock -> expired -> after edit | `{locked:true,by:"Admin"}` -> `locked:false` -> revision 1, new amount |
| R-05 | Monthly statement | never locked, revision 0 |
| R-06 | Share route, good token | 200 + exact keys + no-store |
| R-07 | Garbage/forged/swapped/replaced-link token | 404, no data, no-store |
| R-08 | Share route during lock | locked, name, revision, own amount |
| R-09 | Removed person's link | never someone else's numbers |

## QR routes (Q-xx)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| Q-01/05 | Share QR, allowed (or NULL list) | 200 image, private no-store | Approach 4 |
| Q-02 | Method not in the ambag's list | 404 | Approach 4 |
| Q-03 | Inactive / unknown / no QR | 404 | Approach 4 |
| Q-04 | Bad token | 404, no image | Approach 3 |
| Q-06 | Member QR route (no statement) | stays active-only: 401 signed out, 200 active, 404 inactive | Approach 4 |

## Known deviations found by this suite

See the run report: S-11 and M-06 fail.
