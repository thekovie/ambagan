# App feel, ambag editing and per-ambag payment methods

Profile: lean. Base branch: `main` (squash). Baseline: `.shots/before/` (108 states, 390/820/1280, dark for dashboard, ambag new/detail, member dashboard/pay; geometry JSON beside each PNG).

## User's message (verbatim)

> do a ui/ux audit and spot problems if there areas needs to be fixed. for example, when setting a date the width is way different. maybe we can use a calendar component instead using native? so spot problems, and patch them properly. for setting ambagans, there are times when i add a guest user, website crashes for some reason, fix that. also, allow me to edit the ambagan page if no one turned in their proof of the payment, if someone is trying to send their proof of payment while im editing the amount, put a lock into it or notify them that the user is editing the info. for payment methods, allow me to choose both on ambagan and shared subscriptions which ones i allow to choose for payments to be used to repay me back. going back to ui/ux, i know there is a lot of things lacking there so make sure you audit properly, make it feel like an app with best ux possible, you can add animations if it makes the experience better.

## Slices

| Slice | Scope | Status |
|---|---|---|
| 1 | Guest crash, edit ambag + lock, allowed payment methods (ambag + plan), migration 0006 | Status: landed (PR #73) |
| 2 | Calendar picker, toasts, motion/transitions, control-size and mobile fixes from the audit | Status: landed (PR #74) |

## Ask ledger

| # | User's words | Planned change | Slice | Status |
|---|---|---|---|---|
| U1 | "do a ui/ux audit and spot problems … patch them properly" | Audit list below (§Audit); every P1/P2 item patched | 2 | done |
| U2 | "when setting a date the width is way different" | Replace both native date fields with one `DateField` (calendar popover); width = sibling inputs on every engine | 2 | done |
| U3 | "maybe we can use a calendar component instead using native?" | shadcn `Calendar` (react-day-picker) in a base-ui Popover, Manila `YYYY-MM-DD` strings (D1) | 2 | done |
| U4 | "when i add a guest user, website crashes for some reason, fix that" | Version-skew protection (`deploymentId`) + guest/create/cancel/plan actions never throw into `error.tsx` (D2) | 1 | done |
| U5 | "allow me to edit the ambagan page if no one turned in their proof of the payment" | `/admin/ambag/[id]/edit` reusing `BillBuilder`; `updateBill` refuses once any statement is not UNPAID/OVERDUE (D3) | 1 | done |
| U10 | (D7 answer) "Email them" | "Ambag updated" email to people whose share or due date changed | 1 | done |
| U6 | "if someone is trying to send their proof … while im editing the amount, put a lock into it or notify them" | Edit lock on the bill while the edit page is open + amount/version check on submit (D4) | 1 | done |
| U7 | "allow me to choose both on ambagan and shared subscriptions which ones i allow to choose for payments" | Allowed-methods picker on the ambag builder/edit and the plan form; members only see and may submit to those | 1 | done |
| U8 | "make it feel like an app with best ux possible" | Toasts, page transitions, step/disclosure motion, route skeletons, consistent controls (§Audit) | 2 | done |
| U9 | "you can add animations if it makes the experience better" | Motion list in §Audit, all gated on `prefers-reduced-motion: no-preference` (DESIGN.md) | 2 | done |

## Today

- **Date fields** (only two): `src/app/admin/ambag/new/bill-builder.tsx:200` (`type="date"`), `src/app/(member)/pay/[statementId]/payment-form.tsx:232` (`datetime-local`, also rendered on `/s/[token]`). Chromium measures them equal to neighbours (316/351/389 px, `.shots/before/meas-*.json`); the mismatch is WebKit/iOS intrinsic sizing (no date CSS in `globals.css`, grid cells lack `min-w-0`). Headless Chromium cannot show the native popup.
- **Guest crash**: not reproduced (shooter tried name-only, email, duplicates, double-click, unicode, HTML; 0 console/server errors). Code path `guest-form.tsx:16-63` → `addGuestInlineAction` (`actions.ts:118-128`) has no try/catch, so any throw unmounts the builder into `admin/error.tsx`. No `deploymentId`/`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (`next.config.ts:21`): after every redeploy, a page left open (installed PWA on a phone) calls a stale action id → "Failed to find Server Action" → error page. Adding a guest is often the first action on a long-open builder. `PaymentForm` already guards this pattern (`payment-form.tsx` ~70-80).
- **Edit**: none. Detail page says it can't be edited (`ambag/[id]/page.tsx` ~124). `cancelBill` (`src/server/bills/cancel.ts:27-62`) uses `CANCELLABLE = UNPAID|OVERDUE` (`statements.ts:31`) under the write lock: same rule we need for "no proof yet".
- **Submit**: `submitPayment` (`src/server/payments/submit.ts:28`) is one immediate transaction; no amount check (mismatch is only checked at approval, `verify.ts` ~50-70). Methods checked only for `isActive` (`submit.ts:44-46`).
- **Methods**: global `payment_method` table (`schema.ts:242`), no link to bill or plan. Listed at `pay/[statementId]/page.tsx:26`, `statements/[id]/page.tsx:40`, `share/view.ts:55`.
- **Realtime**: only `PendingRefresh` (60s + focus, admin shell). Member/guest pages never refresh.
- **Ambag id churn**: `/admin/ambag/new/page.tsx:20` makes a new `billId` per server render; a refresh (`PendingRefresh`) may re-render it and change the idempotency key mid-form. Not the crash cause (`addGuestInlineAction` revalidates `/admin/members`, `actions.ts:126`).
- **Version skew** (plan check): Next 16.4.6 sends `x-deployment-id` on actions, but a stale action id makes the client throw `UnrecognizedActionError` with no reload (`next/dist/client/components/router-reducer/reducers/server-action-reducer.js:103-105`); `deploymentId` only reloads on navigation. Single-container deploy = the old server is gone, so every stale tab hits this.

## Approach

### Slice 1
1. **Crash**: every guarded client form catches `unstable_isUnrecognizedActionError(e)` (`next/navigation`) and shows "This page is out of date. Reloading…" then `location.reload()` (incl. the share pay form, `submitSharedPaymentAction.bind`). Defence in depth: Dockerfile build stage gets `ARG NEXT_DEPLOYMENT_ID` + `ENV NEXT_DEPLOYMENT_ID=$NEXT_DEPLOYMENT_ID`; `next.config.ts` sets `deploymentId: process.env.NEXT_DEPLOYMENT_ID ?? String(Date.now())`. Wrap `addGuestInlineAction`, `createBillAction`, the new update action, cancel and plan actions in the `PaymentForm` pattern (try/catch + `unstable_rethrow`, return `{error: "Something went wrong. Your changes are still here — try again."}`). Move the `billId` into the builder's first client render (stable `useState(() => props.billId)`), so a refresh can't swap it.
2. **Edit**: `/admin/ambag/[id]/edit` renders `BillBuilder` with new props `mode: 'create'|'edit'` and `initial` (today all builder state starts blank, `bill-builder.tsx:52-77`, action hardwired at :62). `initial` is built server-side from `bill.splitInput`/`splitResult` by a tested inverse of `buildSplitInput`/`buildItemsSplitInput` (amount text re-derived as `pesosText`). Edit mode: action `updateBillAction`, hidden `expectedRevision`, button "Save changes"/"Saving…", summary sentence rewritten. A person in the bill who was deactivated since keeps a locked row (never silently cancelled). Success redirects to `/admin/ambag/[id]?updated=1` with a banner like `?created=1`. Errors (like `CREATE_ERRORS`): `PAYMENT_ARRIVED` ("Ana just reported a payment, so this can't be changed now."), `STALE_REVISION`, `BILL_CANCELLED`, `LOCK_LOST`, `LOCKED_BY_OTHER`; builder state kept on every error. A double-submit returns ok when stored state already equals the submission. `updateBill(db, {billId, actorId, input, expectedRevision})` in `src/server/bills/update.ts`, one immediate transaction: refuses cancelled bills and any non-cancelled statement outside `CANCELLABLE`; recomputes `computeSplit(input, bill.id)`; updates bill + statements (`amountMinor`, `outstandingMinor`, `dueAt`); cancels removed people (`cancelStatementIn`), inserts added ones (export `insertShareStatement`); bumps `bill.revision`; audit entry. Re-adding someone whose statement on this bill is CANCELLED reactivates that row (status, amounts, dueAt, cancelledAt/cancelReason cleared, same reference and link) — inserting would hit `statement_bill_user_uq` (`schema.ts:208`). Removed people are cancelled with reason "Removed from this ambag". A past due date is accepted only if it equals the stored one (`create.ts:92` rule otherwise); moving dueAt later flips OVERDUE back to UNPAID. Emails on edit (D7): queue an "ambag updated" email (new template via `renderEmail`, dedupe key per bill+revision+user, skipped for placeholder guest emails like `notify.ts` does) to each remaining person whose amount or due date changed: new share, due date, pay link. Detail page gets an "Edit" button when editable, otherwise the reason ("Ana already reported a payment").
3. **Lock** (D4): a client effect on the edit page calls server action `claimEditLock` (never a write during render: prefetch/strict mode). One immediate transaction: no statement outside CANCELLABLE, lock absent/expired/mine → set `editing_by`, `editing_until = now + 5 min`; otherwise the page shows the reason and a link back, no form. Heartbeat = same action every 60 s while visible; re-claim on `visibilitychange`→visible and `pageshow` persisted. Release: `releaseEditLock` action on save/unmount; no `pagehide` release (sendBeacon can't call an action) — the 5-min expiry covers a closed tab. If the lock expired while hidden, save still runs, guarded by `expectedRevision` + statement status. While live: pay page (`/pay`, `/s/[token]`) shows a banner "Kovie is updating this ambag. Sending is paused for a moment." and disables Send; `submitPayment` refuses with `BEING_EDITED`. Status endpoints: `GET /api/statements/[id]/edit-status` (session + ownership like `getStatementForUser`) and `GET /api/s/[token]/edit-status` (`requireShareAccess`), returning `{locked, by, revision, amountMinor}` with `Cache-Control: private, no-store`; polled every 15 s only while the banner shows and the page is visible, plus once on `visibilitychange`. When the revision changes: amount field takes the new outstanding unless the member edited it; destination falls back to the first allowed method if its choice disappeared; reference, date, notes kept. Check order in `submitPayment`: NOT_FOUND, NOT_PAYABLE, BEING_EDITED, STATEMENT_CHANGED, destination; revision only checked when `statement.billId` is set; `expectedRevision` added to `parsePaymentFormData`/`PaymentInput` and both submit actions; copy in `refusalMessage`. Independently, the form posts `expectedRevision`; `submitPayment` refuses `STATEMENT_CHANGED` ("The amount just changed to ₱X. Check it and send again.") so a tab opened before an edit can't submit a stale amount. Admin save refuses `PAYMENT_ARRIVED` if a payment landed first (the transaction order decides).
4. **Allowed methods**: migration `0006`: `bill.allowed_method_ids` and `subscription.allowed_method_ids` (nullable JSON text; NULL = every active method), `bill.revision int not null default 0`, `bill.editing_until int null`, `bill.editing_by text null`. One resolver `listMethodsForStatement(db, statement)` in `src/server/payments/methods.ts` (allowed ∩ active, ordered by `sortOrder`), Branch on `statement.billId`: set → `bill.allowed_method_ids`; else → the statement's plan column (never the hidden ONE_OFF plan's, left NULL). Sites: `pay/[statementId]/page.tsx:26`, `statements/[id]/page.tsx:40`, `share/view.ts:55` (+ its `payable` branch), `submit.ts:44-46`, `api/s/[token]/qr/[methodId]/route.ts`. The member QR route (`api/payment-methods/[id]/qr`, no statement) stays active-only: the list filters what is shown and accepted, not image secrecy. Deleted ids in a list are ignored by the intersection. Picker: checkbox group "How can they pay you back?" on the builder's first step (STEPS[0]) and in `SubscriptionForm` (new and existing plans; NULL shows all ticked); both save paths require ≥1 active method; no active methods → link to /admin/settings and Next blocked.

### Slice 2
See §Slice 2 at the end of this doc.

Rejected: an edit lock alone (a tab opened before the edit still submits the old amount); a version check alone (user asked for a lock/notice *while* editing); join tables for methods (FK cascade work in `deletePaymentMethod` for no user-visible gain); a hand-built calendar (keyboard grid + ARIA is the hard part and react-day-picker already does it).

## Audit (findings, slice 2 unless marked)

| # | Pri | Where | Problem | Fix |
|---|---|---|---|---|
| A1 | P1 | `bill-builder.tsx:200`, `payment-form.tsx:232` | Native date/datetime: WebKit sizes them differently; inconsistent pickers across devices | `DateField` / `DateTimeField` (calendar popover; time as two selects) |
| A2 | P1 | all forms | No toast layer; success is inline text or a `?created=1` banner | base-ui Toast (installed) mounted in root layout; success toasts for create/save/approve/decline/send/copy |
| A3 | P1 (slice 1) | guest, create, cancel, plan actions | Thrown action → whole page to `error.tsx`, form state lost | guarded actions (Approach 1) |
| A4 | P2 | whole app | No page transitions; `tw-animate-css` imported but unused | React `ViewTransition` (Next 16.4 docs `02-guides/view-transitions.md`): cross-fade + slight slide on route change, dock stays put |
| A5 | P2 | `bill-builder.tsx:161,215,245` | Builder steps swap instantly and jump-scroll | Slide/fade between steps (direction-aware) |
| A6 | P2 | 10 `<details>` disclosures | Open/close snap | `::details-content` height transition (`interpolate-size: allow-keywords`), chevron already rotates |
| A7 | P2 | `(auth)`, `/s/[token]`, `/guide` | No `loading.tsx`; elsewhere one generic skeleton | `loading.tsx` for those; list-shaped skeletons for ambag list, payments, statements |
| A8 | P2 | `ambag/[id]/bill-actions.tsx:122` | Email input `h-10 w-64` (40 px, fixed 256 px) | standard `Input`, `w-full sm:w-64` |
| A9 | P2 | `notifications/email-controls.tsx:53` | `Button size="xs"` 32 px < 44 px floor | `size="sm"` (44 px) |
| A10 | P2 | `subscription-form.tsx` | Issue/due-day selects 150 px vs 316 px inputs at 390 | full-width in their grid cell |
| A11 | P3 | `bill-builder.tsx:289-305` | Per-person split inputs `w-20..w-32` cramped at 320 px | stack amount under name below `sm` |
| A12 | P3 | `layout.tsx:27-30` | `theme-color` follows OS scheme, not the manual theme toggle | update the meta from the toggle |
| A13 | P3 | `globals.css` | No `touch-action: manipulation` on controls; no `overscroll-behavior` on shell | add both |
| A14 | P3 | lists (ambag, payments, statements, members) | Rows appear with no entrance; status changes snap | staggered fade-in (≤ 8 rows, 30 ms step); status pill colour transition |
| A15 | P3 | buttons/cards | Press feedback is colour-only | `active:scale-[0.97]` on buttons and tappable cards |

Not checked line-by-line: members, notifications, guide, privacy, login and invite pages (pattern-scanned only). Slice 2 is not done until those screens have findings recorded here and patched.

## Reuse

- `BillBuilder` for edit (all state seeds from props; `billId` is the rounding seed, so edits keep the same odd-centavo placement).
- `CANCELLABLE` + the `cancel.ts:43-47` check, `cancelStatementIn`, `insertShareStatement` (export it), `computeSplit`.
- `PaymentForm` try/catch + `unstable_rethrow` pattern for every guarded action.
- `ConfirmButton`, `EmptyState`, `useFocusFirstError`, `.skeleton`, base-ui Popover (`dock.tsx`) and Toast.
- `manilaDateKey`, `endOfManilaDay`, `toLocalInputValue` for the picker values.

## Not doing

- Live push (SSE/websockets); polling only while a lock banner is visible.
- Editing after any payment is reported/approved, even if declined later and back to UNPAID: allowed (status is back in `CANCELLABLE`).
- Editing subscription statements already issued (plans keep their own edit form; method choice applies to statements shown from now on).
- New colours, fonts or layout system; DESIGN.md stays the rulebook.
- Receipt image upload (never stored today).

## States

- Edit page: editable; blocked (someone reported → detail shows reason, no Edit button; direct URL redirects with that reason); save refused because a payment arrived; cancelled bill.
- Pay page / share page: normal; locked banner (Send disabled); lock clears (banner leaves, page refreshes, amount updates); stale amount refused after an edit; only allowed methods listed; single allowed method (hidden radio, as today `payment-form.tsx:117`); no allowed active method (existing "no method" message).
- Builder/plan form: all methods ticked (default); some unticked; none ticked → inline error; no methods configured → link to Settings.
- Guest add: success; validation error; server error (inline, builder state kept); stale deployment (full reload).
- Widths 390/820/1280, light + dark.

## Decisions

| # | Decision | Options | Recommendation | Answer |
|---|---|---|---|---|
| D1 | Calendar | shadcn Calendar (react-day-picker) in base-ui Popover / hand-built on Popover | shadcn Calendar: `components.json` is shadcn already; keyboard grid + ARIA included | shadcn Calendar (user) |
| D2 | Guest crash fix | deploymentId + guarded actions + stable billId / ask for the error code first and fix only that | all three (none reproduced; each is a real defect) | all three; user not sure of crash context — final summary must say exact cause not found |
| D3 | What edit can change | everything the builder has, incl. adding/removing people / amounts, title, note, due date only | everything (reuse builder) | everything (user) |
| D4 | Lock | edit lock + banner + version check / version check only / lock only | lock + banner + version check | lock + banner + version check (user) |
| D5 | Mobile scope | responsive only / responsive + native feel / mobile-first | responsive + native feel | responsive + native feel (user) |
| D7 | Email people when an edit changes their share or due date | no email (the pay/share page shows the new amount; a stale submit is refused) / email them | no email (not asked for; plan check flagged it as new scope) | email them (user) |
| D6 | Order | slice 1 = crash, edit, methods; slice 2 = UI / reverse | features first (backend + migration settle the screens slice 2 polishes) | features first (user) |

## Assumptions

- NULL allowed list = every active method, now and later. Ticking all stores NULL (user approved, post-build); a partial list stays fixed.
- People added or re-added in an edit get the normal new-ambag email (user approved, post-build).
- A deactivated or deleted method silently drops out of every allowed list; if that leaves none, members see the existing "no method" message.
- Past payments to a method later disallowed still render (joins on `destinationMethodId` only).
- Removed people are not emailed (cancel path sends none today).
- Lock: 5 min expiry, 60 s heartbeat, released on save/unmount. A second admin opening edit gets "Someone else is editing this" and a link back, no form.
- "Ambag updated" email only to people whose amount or due date changed.
- Toasts: bottom-centre above the dock on phones, bottom-right on desktop; 4 s; `role=status`.
- Animations ≤ 250 ms, reduced-motion = none.

## Mockups (text sketch)

```
M1 Ambag detail, editable                M1b Ambag detail, locked by a payment
┌────────────────────────────┐           ┌────────────────────────────┐
│ ← All ambag                │           │ ← All ambag                │
│ Trip to Tagaytay   [Edit]  │           │ Trip to Tagaytay           │
│ ₱4,500 · due Dec 27        │           │ ₱4,500 · due Dec 27        │
│ …people & statuses…        │           │ ⓘ Ana reported a payment,  │
│ [Cancel ambag]             │           │   so this can't be edited. │
└────────────────────────────┘           └────────────────────────────┘

M2 Builder step 1 (new + edit)            M3 Member pay, locked
┌────────────────────────────┐           ┌────────────────────────────┐
│ What was it for  [_______] │           │ ⏸ Kovie is updating this   │
│ Total [₱____] Due [📅 Dec 27]│          │   ambag. Sending is paused │
│ How can they pay you back? │           │   for a moment.            │
│ [✓] GCash  [✓] Maya  [ ] BPI│          │ Your share ₱1,125          │
│                    [Next →]│           │ …form (disabled)…          │
└────────────────────────────┘           │ [ Send ] (disabled)        │
                                         └────────────────────────────┘
M4 Date field open
┌────────────────────────────┐
│ Due  [📅 Sat, Dec 27    ▾] │
│ ┌──────────────────────┐   │  one Popover at every width
│ │ ‹  December 2026  ›  │   │
│ │ S M T W T F S        │   │  past days disabled (DUE_IN_PAST)
│ │ … grid …             │   │
│ │ [Today]              │   │
│ └──────────────────────┘   │
└────────────────────────────┘
```

Edit page = M2 builder with header "Edit ambag", primary button "Save changes". `DateField` takes `min`/`max` (due: no past except the stored value; payment date: no future). Adds the `react-day-picker` dependency.

## Done when

- `pnpm typecheck && pnpm lint && pnpm test && pnpm build` pass; `pnpm e2e` passes.
- Migration 0006 via `pnpm db:generate` (journal entry, not hand-written); test asserts existing rows get NULL / 0 / NULL.
- New tests: `updateBill` (incl. re-adding a removed person, past-due edit, double submit),  (edit ok; refused after a report; added/removed people; rounding stable; cancelled refused), lock (submit refused while live, allowed after expiry), `STATEMENT_CHANGED`, `listMethodsForStatement` (NULL, subset, inactive dropped), submit refuses a non-allowed method, migration 0006 test (pattern `tests/migration-0005.test.ts`), `authz-guard` covers new actions.
- Manual/QA: edit flow; lock banner appearing/clearing on a second browser; method picker on builder and plan; guest add with a forced server error keeps builder state.

## Skills

- DESIGN.md / PRODUCT.md (project rulebook), `frontend-a11y` (calendar grid, toasts), `mobile-native`, `make-interfaces-feel-better`, `motion-ui` (slice 2), `database-migrations` (0006), `error-handling` (guarded actions).

## You need to do

- [ ] After slice 1 deploys: migration `0006` runs on start; take a backup first.
- [ ] Pass `--build-arg NEXT_DEPLOYMENT_ID=$(git rev-parse --short HEAD)` when building the image (otherwise build time is used, which also works).

## Slice 2 — app feel: calendar, toasts, motion, audit fixes

Status: landed (PR #74)

Branch `feat/app-feel` from `main` at `648ea9f`. Baseline: `.shots/before/` (86 states at 390/820/1280, dark at 390 for 5 screens, `.geometry.json` beside each, `measurements.md`). Research brief: researcher report in this session; findings folded in below. Ask-ledger rows U1, U2, U3, U8, U9. Decisions D1 (shadcn Calendar) and D5 (responsive + native feel) still apply.

### Today (re-verified on `648ea9f`)

- Date fields: `bill-builder.tsx:239` (`type="date"`, value posted via hidden `name="dueDate"` at `:192`, `YYYY-MM-DD`); `payment-form.tsx:286-294` (`datetime-local`, `name="transactionDate"`, `YYYY-MM-DDTHH:mm`, regex `src/server/payments/form.ts:44`, OCR writes the same string `src/lib/ocr/apply.ts:45`). Baseline measures both 316×48 = siblings in Chromium (`.shots/before/measurements.md`); the width bug is WebKit/iOS only (intrinsic date sizing; grid cells `bill-builder.tsx:208`, `payment-form.tsx:204` lack `min-w-0`).
- Due-date rule: past dates refused on create (`create.ts:91`); on edit a past date is kept only if it equals the stored one (`update.ts:97-98`).
- `react-day-picker`/`date-fns` not installed; React 19.3.0; shadcn style `base-nova` (`components.json:3`) has a `calendar` registry entry. `@base-ui/react` 1.9.0 ships `popover` and `toast`.
- No toast layer. Success today: banners `?created=1`/`?updated=1` (`ambag/[id]/page.tsx:69-81`, stick on refresh), `?sent=1` (`(member)/payments/page.tsx:29-34`, `s/[token]/page.tsx:63`), inline "Saved."/"Done."/"Created N statements" in 9 forms (list below), silent approve/decline/cancel/deactivate/plan join-leave/add guest.
- Motion: `tw-animate-css` imported, unused. Buttons already press-scale 0.98 (`button.tsx:8`); cards, dock items, chips, stepper don't. Builder steps are `hidden` sections, instant (`bill-builder.tsx:200,255,286`). 10 `<details>` in 3 styles, snap open. `ViewTransition` available in React 19.3 with no Next config (`next/dist/docs/01-app/02-guides/view-transitions.md`; must wrap in `page.tsx`, layouts don't remount).
- Stale-action guard (`src/lib/stale-action.ts:12`) covers 5 forms; login, invite, code step, profile, approve/decline, members, settings, statements, notifications forms are unguarded (a throw or a redeploy lands on the error page).
- Mobile baseline: viewport OK (Next default + `viewportFit: cover`), tap highlight off (`globals.css:152`), hover gated (Tailwind 4 `hover:` = `@media (hover:hover)`), inputs 16px, `dvh` everywhere, safe-area on dock/main. Missing: `touch-action`, `overscroll-behavior`; wrong: `theme-color` ignores the manual theme toggle (`layout.tsx:27-30`, `theme-toggle.tsx:17-25`).

### Audit, completed (P1/P2 are in scope; P3 in scope unless marked "skip")

Original A-rows (§Audit) with corrections: A6 chevron rotates only in 2 of 10; A15 buttons already done, gap is cards/dock/chips/stepper (use DESIGN.md's 0.98, not 0.97); DESIGN.md:195 button sizes are stale (`sm` is 44 px) — fix the doc line.

| # | Pri | Where | Problem | Fix |
|---|---|---|---|---|
| F-A | P1 | login, invite, code step, profile, review approve/decline, members, settings, statements, notifications forms | Unguarded actions → error page on throw/redeploy | Wrap in `guardAction`; `InviteAccept` renders `state.error` |
| F-B | P2 | `edit-lock-banner.tsx:10` + `payment-form.tsx:335` | Lock banner pops in (layout shift) and the form repeats it in other words | Banner slides in; drop the form copy |
| S-1 | P2 | `edit/edit-gate.tsx:47` | Plain text while claiming lock, then builder pops in | Builder-shaped skeleton, fade in |
| S-2 | P3 | `edit/page.tsx:53` | Heading "Edit ambag" has no name | "Edit · {title}" |
| S-3 | P2 | `ambag/[id]/page.tsx:69-81` | `?created/?updated` banners persist on refresh, shift layout | D9 |
| S-4 | P3 | `ambag/[id]/page.tsx:119` | `aria-label` on a bare span | sr-only text |
| S-5 | P2 | `method-picker.tsx:38` | Chip width jumps when the check icon appears | Reserve icon space; press feedback |
| M-1 | P2 | `member-row.tsx:114` | Email input `h-11 w-56` (A8 sibling) | Standard `Input`, `w-full sm:w-56` |
| M-2/M-3 | P2 | member deactivate/reactivate, plan join/leave, add guest | No success feedback | Toast |
| M-4 | P3 | `members/page.tsx:35` | Add-friend sheet `max-w-2xl` vs full list | skip |
| N-2 | P3 | `notifications/page.tsx:65` | 5 tiles in 2 cols → orphan at 390 | Last tile `col-span-2` below `sm` |
| N-4 | P2 | `notifications/page.tsx:116-119` | Long email clipped silently | `break-all` |
| N-5 | P3 | `email-controls.tsx:15-21` | Result text shifts the row | Toast |
| G-1 | P2 | `/guide` | No loading state | `guide/loading.tsx` |
| G-2 | P3 | `guide/page.tsx:16` | Cards left-stuck ≥820 | `mx-auto` |
| G-3 | P3 | guide jump links | Instant jump | `scroll-behavior: smooth` under no-preference |
| G-4 | P2 | `guide/content.ts:93` | Copy predates slice 1 (per-ambag methods, editing) | Update copy |
| L-1 | P2 | `auth-frame.tsx:24`, `s/[token]/layout.tsx:29` | Privacy link ~28 px tall | `inline-flex min-h-11 items-center` |
| L-2 | P3 | `privacy/page.tsx:36-41` | Wordmark link no `min-h-11` | add |
| L-3 | P2 | `(auth)`, `/s/[token]` | No loading state | `loading.tsx` small card skeleton |
| L-5 | P3 | `code-step.tsx:118` | Empty status line leaves a gap | `empty:hidden` |
| L-6 | P3 | `login-form.tsx:30-43` | Email field lacks `enterKeyHint`, `autoCapitalize` | add |
| F-C | P3 | `ambag/[id]/page.tsx:140` | Candy button per review row | skip (one row is the normal case) |
| N-3 | P3 | notifications filter | Separate Filter press | skip (works, no-JS friendly) |

### Approach

1. **Dates (A1, U2, U3).** `pnpm dlx shadcn add calendar` (adds `react-day-picker`, `date-fns`; fix the `cn` import). New `src/components/date-field.tsx`: `DateField` = trigger styled like `Input` (`h-12 w-full`, calendar icon, "Sat, Dec 27") opening a base-ui Popover (the `dock.tsx:73-89` recipe, same 200 ms open motion) with the Calendar, `min`/`max`, "Today" button; value is the same string state, posted under the existing name. `DateTimeField` = `DateField` + hour and minute `NativeSelect`s (12-h with AM/PM, minutes in 1-min steps) composing `YYYY-MM-DDTHH:mm` into a hidden `name="transactionDate"`; OCR keeps writing the string. Due: `min` = today, or the stored date when editing a past-due bill. Payment: `max` = today, `min` = today − 180 days (`form.ts:12,68` `MAX_PAST_DAYS`); the server accepts up to 24 h ahead (`form.ts:11`), so `max` limits the day only. Grid cells get `min-w-0`.
   - Calendar `mode="single"` + `required` (re-clicking the selected day can't clear it; `ready` needs `dueDate.length > 0`, `bill-builder.tsx:170`); popover closes on pick; week starts Sunday.
   - Trigger is `<button type="button">` with the Label's `htmlFor` id, forwarding `aria-invalid`/`aria-describedby` (`useFocusFirstError` targets `[aria-invalid="true"]`, `src/lib/use-focus-first-error.ts:12`; `payment-form.tsx` passes `bad()`/`describe()`).
   - `YYYY-MM-DD` ↔ Date via local-midnight construction (never `new Date(str)`, which is UTC); `today`/`min`/`max` from `manilaDateKey(new Date())`, not the device date.
   - Popover `side="bottom"` with flip, `collisionPadding` bottom = `6rem + safe-area` (dock), width `w-[min(21rem,calc(100vw-1.5rem))]` like `dock.tsx`; day cells 44 px.
   - Pure helpers `toTimeParts`/`fromTimeParts` (12 h ↔ `HH:mm`, 12 AM/12 PM, zero-padded) with a unit test.
2. **Toasts (A2).** Client `Toaster` (base-ui Toast) in `layout.tsx:44`, `toast()` helper via `createToastManager`. Bottom-centre above the dock and the builder's sticky bars on phones, bottom-right ≥`sm`; 4 s; `role=status`; enter/exit 200 ms. Uses: per D9/D10.
   - Base-ui 1.9: `ToastRoot` is `role="dialog"`, viewport `role="region" aria-live="polite"` (`toast/root/ToastRoot.js:423`, `viewport/ToastViewport.js:180-181`). Set `timeout={4000}` on the provider. e2e asserts with `getByText` on the toast title.
   - Fire the toast from the action wrapper/submit handler after the action resolves, never from a component effect (approve/decline/cancel/deactivate revalidate and unmount the row).
   - Offset: `calc(6rem + env(safe-area-inset-bottom))` on dock pages, plus the sticky step bar inside the builder; `1rem + safe-area` on dockless pages (`(auth)`, `/s/[token]`, `/guide`, `/privacy`).
   - Copy buttons keep their "Copied" label, no toast.
3. **Motion (A4–A6, A14, A15, U9).** All under `prefers-reduced-motion: no-preference`, ≤250 ms, `--ease-out-expo`. Page transitions per D8: one `<PageTransition>` = `<ViewTransition enter="page-in" exit="none" default="none">` in each `page.tsx`; `::view-transition-new(.page-in)` keyframe only under no-preference; `::view-transition{pointer-events:none}`; top bar (`app-shell.tsx:34`) and dock (`dock.tsx:67`) get `viewTransitionName` + the doc's anchoring CSS (`::view-transition-group(n){animation:none;z-index:100}`, `::view-transition-old(n){display:none}`, `::view-transition-new(n){animation:none}`). No `transitionTypes`, so no directional slides anywhere. Reduced motion: add the doc's `@media (prefers-reduced-motion: reduce){::view-transition-old(*),::view-transition-new(*),::view-transition-group(*){animation-duration:0s!important;animation-delay:0s!important}}` — the existing rule (`globals.css:632-641`) only matches `*`. Builder steps: keyframe fade + 12 px slide on the revealed section (and the summary `:355` and total chip `:392` with step 2), direction from step change; off-screen step stays `hidden`; the step scroll (`bill-builder.tsx:120`) becomes `behavior:'smooth'` under no-preference, instant otherwise. `<details>`: `interpolate-size: allow-keywords` + `::details-content` height/opacity transition (also zeroed under reduce); unify chevron rotation on the pill style only. Where Safari/Firefox lack `::details-content`/`interpolate-size`, the snap is the accepted fallback. List rows: per D8 (stagger only if page transitions are off). Status pill `transition-colors`. Press `active:scale-[0.98]` on tappable cards, dock items, More-sheet links, chips, stepper. Lock banner (F-B): translate + opacity on mount, its space already in flow (no height animation); no exit animation (it unmounts). Banner reworded to "Kovie is updating this ambag."; the line beside the disabled Send stays: "Sending is paused until Kovie is done." 
4. **Controls and mobile (A8–A13).** A8/M-1 widths; A9 `size="sm"`; A10 keep Issue/Due day side by side, each select `w-full` in its half (`subscription-form.tsx:141`); A11 below `sm`: row 1 = name + computed amount, row 2 = the input `w-full` (`bill-builder.tsx:327-345`); `sm`+ unchanged; A12 on toggle and in `THEME_INIT` (after `DOMContentLoaded` if the metas aren't parsed yet) set `content` of both `meta[name=theme-color]` to `#1e111b` (dark) or `#fff4f2` (light), literals from `layout.tsx:27-30`; A13 `touch-action: manipulation` on `a, button, input, select, textarea, label, summary`. No `overscroll-behavior` (members and guests have no auto-refresh, `PendingRefresh` is admin-only `app-shell.tsx:54`, so pull-to-refresh is their refresh).
5. **Loading (A7, G-1, L-3, S-1).** `loading.tsx` for `(auth)`, `/s/[token]`, `/guide`; list-shaped skeletons for ambag list, payments, statements (admin + member); builder skeleton in the edit gate.
6. **Rest of the audit table** as listed; `guardAction` on every remaining form (F-A).

Rejected: hand-built calendar (D1); `template.tsx` for transitions (undocumented in Next 16.4 docs); framer-motion (CSS + `ViewTransition` cover every listed motion with no dependency).

### Reuse

`guardAction`, base-ui Popover recipe from `dock.tsx`, `Input`/`NativeSelect`/`buttonVariants`, `.skeleton` + `PageSkeleton`, `manilaDateKey`, `toLocalInputValue`, `formatDate`, existing keyframe pattern in `globals.css`.

### Not doing

New colours/fonts; framer-motion; directional slides on browser back/forward (no transition type there); live push; the P3 rows marked skip; changing server date validation.

### States

- DateField: closed (value shown), open, today, disabled past days, past stored due date (edit), keyboard nav, 390 popover fits the viewport above the dock, dark.
- DateTimeField: OCR-filled, manual, future refused by `max`.
- Toasts: one, two stacked, dismiss, reduced motion, dark, 390 above dock and above builder sticky bar.
- Page transitions: forward between dock tabs, refresh (no animation), loading fallback, reduced motion.
- Builder: step forward/back animation; edit gate skeleton.
- Details: open/close each of the 3 styles.
- Lists: first paint stagger; status change colour transition.
- Login/invite: server error shown inline; stale deploy reload.
- Widths 390/820/1280, light + dark.

### Decisions

| # | Decision | Options | Recommendation | Answer |
|---|---|---|---|---|
| D8 | Page transitions | A: `ViewTransition` in every `page.tsx` (25) via one shared `<PageTransition>` wrapper, cross-fade + 8 px rise, `default="none"` so 60 s refreshes don't animate / B: no route transitions, in-page motion only | A — user asked for app feel; React 19.3 supports it with no config; wrapper keeps it one component | A: fade + rise, no list stagger (user) |
| D9 | URL-param banners `?created=1`, `?updated=1` (`ambag/[id]/page.tsx:69-81`), `?sent=1` (`(member)/payments/page.tsx:29-34`, `s/[token]/page.tsx:63`) | A: short toast, keep any guidance inline once (created: "copy their link below"), strip the param with `replaceState` / B: toast only / C: leave banners | A — created banner carries guidance a 4 s toast can't hold; stripping fixes refresh-persistence (S-3); e2e `:198` (`/payments\?sent=1/`) and `:432` (`/\?updated=1/`) switch to text asserts | A: toast + keep guidance, strip param (user) |
| D10 | Inline success text (inventory below) | A: toast the short confirmation; keep inline only the sentences that carry info (fee-applies-later, run summary, emailed address) plus errors and copyable-link panels / B: toast everything, 8 s for informative ones / C: keep all inline, add nothing | A — a 4 s toast loses the informative ones (`subscription-form.tsx:284`, `statements/actions.ts:130`, `ambag/actions.ts:175`); e2e `:147,:178,:289,:485,:491,:495` move to toast text | A: toast short, keep informative inline (user) |
| D11 | Time input on the payment date | A: hour + minute selects (+AM/PM) beside the calendar / B: keep native `type="time"` | A — native time has the same WebKit sizing problem the user flagged | A: hour/minute/AM-PM selects (user) |

Inline success inventory (D10): `settings/profile-form.tsx:41` "Saved."; `admin/settings/payment-method-form.tsx:131` "Saved."; `subscriptions/subscription-form.tsx:284` fee sentence (informative); `statements/actions.ts:58` "Created N statements"; `statements/actions.ts:130` + `daily-run-panel.tsx:18` run summary (informative); `ambag/actions.ts:175` "Saved, and emailed to …" (informative); `notifications/email-controls.tsx` results; silent today: approve, decline, cancel statement, deactivate/reactivate, plan join/leave, delete method, add guest.

### Assumptions

- Build deviations (user approved): no `loading.tsx` on `/s/[token]` (a loading boundary streams `notFound()` as HTTP 200, breaking the plain-404 private-link contract, e2e `:322`); rotating chevron added to the Settings method-card disclosures; smooth scroll scoped to the guide (`[data-smooth-scroll]`).

- Plan-critic (one pass) settled: copy buttons keep the "Copied" label only; the disabled-Send reason stays beside the button and the banner is reworded so they don't repeat; no `overscroll-behavior` (members have no auto-refresh); Issue/Due day selects stay side by side at full half-width.
- Toast duration 4 s; error messages stay inline (never toast-only).
- The calendar week starts Sunday (PH convention).
- DESIGN.md:195 corrected to real sizes; a "Motion" line added (≤250 ms); new tokens `--duration-fast: 150ms`, `--duration-base: 200ms` added to `globals.css` `@theme` beside `--ease-out-expo` (`:61`).
- Mobile scope: responsive + native feel (D5, carried from slice 1).

### Mockups (text sketch)

```
M5 Toast, phone                          M6 Payment date field
┌────────────────────────────┐           ┌────────────────────────────┐
│ …page…                     │           │ When did you pay?          │
│                            │           │ [📅 Mon, Dec 21        ▾]  │
│  ┌──────────────────────┐  │           │ [ 9 ▾] : [41 ▾]  [PM ▾]    │
│  │ ✓ Payment approved  ×│  │           │ (filled by the receipt     │
│  └──────────────────────┘  │           │  reader when it can)       │
│ [ dock ················· ] │           └────────────────────────────┘
└────────────────────────────┘
desktop: same card bottom-right, no dock
```

### Done when

- `timeout 900 pnpm typecheck && pnpm lint && pnpm test && pnpm build` pass; `pnpm e2e` passes with updated assertions.
- No date `<input type="date|datetime-local">` left (`grep`). Unit test for the 12 h ↔ `HH:mm` helpers.
- QA at 390/820/1280 light + dark: every state above; dock and top bar don't flicker during a page transition.
- WebKit: ad-hoc script (not CI; `playwright.config.ts:27` is chromium-only, WebKit build cached locally) measures the DateField trigger vs its sibling input at 390.
- Reduced motion: no animation anywhere (emulate `prefers-reduced-motion: reduce`).

### Skills

`DESIGN.md`/`PRODUCT.md`; `frontend-a11y` (calendar grid, toast live region); `mobile-native` (touch-action, overscroll, theme-color); `make-interfaces-feel-better` + `motion-ui` (durations, press, stagger); Next docs `02-guides/view-transitions.md`.

Follow-ups (5, slice 2): #1 button heights and #2 method-chip icon fixed in PR #74; #4 browser-bar colour after navigation fixed in a follow-up PR (`ThemeColorSync`); #3 and #5 measured on a production build and not reproducible (dev StrictMode artifact; ring ≥5px inside).

### You need to do

- [ ] Nothing for this slice (no migration, no env var).
