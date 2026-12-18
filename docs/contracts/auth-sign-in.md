# Golden contract: email-code sign-in and destination preservation

Sources of truth (not the implementation): `docs/plans/production-polish-brief.md` §4, §5, §11 (cited "brief §4"), and `docs/plans/production-polish.md` Slice 1: ledger A1-A22, "Approach §4/§5", "Slice 1 rules the implementer must not guess" (cited "rules"), States, Decisions D1-D4.
Suite: `bash tests/contract/run.sh` (clean scratch DB, new `AUTH_SECRET`, dev server on :3300, then vitest). Files in `tests/contract/`.

Tiers: **module** = `login-code.ts` / `safe-next.ts` on an in-memory DB with an injected clock. **action** = the real server actions plus the real Auth.js callback, in-process (only Next's headers/redirect, the mail transport and next-auth's wrapper are replaced; the wrapper runs `@auth/core` directly). **http** = running dev server. **ui** = Chromium against the dev server.

## Endpoints and surfaces

| Surface | Contract summary |
|---|---|
| `requestLoginCode` (login page, step 1 and "Send a new code") | Valid email -> `{step:"code", email, next?, resendIn}` for every address, known or not. Known active member gets one mail (fixed subject, code + link). Never reveals membership. |
| `verifyLoginCode` (code step) | Correct open code -> `{url}` to the Auth.js callback with a 60 s single-use token; anything else -> one identical error. |
| `acceptInvite` (invite page) | Valid invite -> code step for the invited address (not editable). Invalid/used/expired -> back to the invite page. |
| `GET /api/auth/callback/nodemailer` | Redeems hand-off token or emailed link once; sets the session cookie; lands on a validated destination or `/`. Deactivated -> `/login/error?error=AccessDenied`, no session. |
| `src/proxy.ts`, `requireUser/requireAdmin` | Signed-out or stale session on a protected page -> `/login?next=<path+query>` (only valid destinations). |

## Module contract (code-module.contract.test.ts)

| ID | Scenario | Input | Expected | Source |
|---|---|---|---|---|
| C-01 | Code format | 3000 draws; `generateCode(()=>42)`; verify "42" vs "000042" | Always `^\d{6}$`; leading zeros kept; spread over the range; "42" is not "000042" | brief §4 "six-digit", "leading zeroes"; A2 |
| C-02 | Keyed storage | Read `login_code`; verify with another secret; verify other address' code | Hash is 64 hex, never the code; wrong secret or address fails | brief §4 "keyed verification storage"; A7 |
| C-03 | 10-minute expiry | Verify at +9:59 / +10:01; read `expires_at` | OK / refused; `expires_at = created_at + 10 min` | brief §4 "10-minute expiration"; A3 |
| C-04 | 5 attempts per code | 4 wrong then correct; 5 wrong then correct (the 6th) | 5th try can succeed; 6th refused even if correct | brief §4 "five verification attempts per code"; A4 |
| C-05 | 10 failed per address per 15 min across resends | 5 wrong, resend, 5 wrong, resend, correct; 9 failed then correct; other address; after 16 min | Locked after 10 (resend does not reset); 9 leaves room; other address unaffected; lock lifts after 15 min | brief §4 "resend ... cannot circumvent"; A11; D4 |
| C-06 | 60 s cooldown | Request at +59 s, +60 s; request inside cooldown then verify old code | Null at 59 s, issued at 60 s; open code stays valid; per address | brief §4 "60-second resend cooldown"; A5 |
| C-07 | New code invalidates old | Issue, resend after 61 s, verify old / new | Old refused, new works; rows marked `invalidated_at`, not deleted | brief §4 "Invalidate previous codes"; A9; rules "Invalidate = mark" |
| C-08 | Single use / replay | Verify twice; 12 sign-ins in a row; refused guess | Second refused; consumed codes do not count as failures; refused guess mints no hand-off token | brief §4 "Invalidate codes after successful verification", "replay"; A8 |
| C-09 | Concurrent verifies | 20 parallel verifies of one correct code | Exactly one true | brief §4 "concurrent verification attempts"; A10 |
| C-10 | Hand-off token | Mint twice | Unique, 64 hex, stored hashed, expires +60 s | Approach §4.3 |

## Destination contract (safe-next.contract.test.ts)

| ID | Scenario | Input | Expected | Source |
|---|---|---|---|---|
| N-01 | Accept in-area paths | `/dashboard`, `/statements/abc?tab=1`, `/payments`, `/payments/123`, `/pay`, `/pay/xyz`, `/admin/payments`, `/settings`, `/guide`, `/statements/abc#frag` | Returned as given; fragment stripped | brief §5; A19; Approach §5 |
| N-02 | Reject vectors | `//evil.com`, `///evil.com`, `/\evil.com`, `\\evil.com`, `https://`, `javascript:`, `data:`, relative, empty, leading space/tab, CR/LF/NUL/DEL raw and as `%0d %0a %00 %09 %7f`, `/api/*`, `/login`, `/invite/*`, `/s/*`, `/`, `..` and `.` segments, `%2e%2e` in any case, `%2f`, `%5c`, `/payments` vs `/paymentsx` `/payment` `/pays` `/administrator` `/dashboards` `/guidebook`, case change, 513 chars, non-strings | `null` (role home). 512 chars accepted, 513 refused | brief §5 "Prevent open-redirect"; Approach §5 (segment boundary, 512, control chars) |
| N-03 | Auth.js redirect callback | 22 URLs: relative and absolute same-origin accepted; other origin, other port, `localhost.evil.com`, userinfo trick, `//`, `/\`, `javascript:`, `/api/*`, traversal, `/paymentsx`, empty | Same-origin safe destination, else `<base>/`. Exactly `/login` allowed (sign-out). `/admin/payments` is passed through (the page refuses members) | Approach §5 "Custom Auth.js redirect"; D-states |

## Action contract (actions.contract.test.ts)

| ID | Scenario | Input | Expected response | Expected side effects | Source |
|---|---|---|---|---|---|
| A-01 | Request, known member | `ana@example.com` | `{step:"code", email, resendIn:60}`; mail subject "Your ambagan sign-in code" with code and link | 1 `login_code` row; `email_log` LOGIN, SENT, payload `{}`, no error; code string absent from every table; failed send logged as FAILED with SMTP error only, reply unchanged; hung SMTP does not delay the reply | brief §4 "Never expose codes in ... email logs"; A13; rules "Email subject" |
| A-02 | Enumeration safety | member, unknown, deactivated, guest; repeat inside cooldown; wrong code for each; 12 wrong codes for member vs stranger; correct code after caps | Identical replies (apart from the echoed address); `resendIn` equal; every wrong/capped/expired reply is the one BAD message | Decoy `login_code` row for every valid address; mail only to the active member; no user row created for strangers | brief §4 "account enumeration"; A10; rules "Decoy rows", "Cooldown" |
| A-03 | Verify happy path and input | correct code; `" 123 456 "`, `"123 456"`, newline, `123-456`, NBSP, tab; 5/7 digits, letters, blank; mixed-case address; invalid/long/missing emails | `{url}` to `/api/auth/callback/nodemailer` with `token,email,callbackUrl`; callback 302 to `/` + `authjs.session-token`; whitespace accepted; malformed refused with the BAD message and without counting an attempt; bad request emails -> "Enter a valid email address." | 1 session; `emailVerified` set; no code rows for invalid input | brief §4 "pasting", A14; rules "Input" |
| A-04 | Attempts, expiry, replay via action | 5 wrong then correct; +10:01 vs +9:59; same code twice; 12 concurrent verifies; new code vs old; resend cannot reset | Refusals identical; exactly 1 `{url}` of 12 concurrent | no hand-off token on refusal; 1 session | A4, A3, A8, A9, A10, A11 |
| A-05 | Hand-off token | redeem twice; at +55 s / +61 s; other email; tampered; 20 concurrent | Second/expired/other-email/tampered refused (`error=` redirect, no cookie); exactly 1 cookie of 20 | 1 session row | Approach §4.3 "single-use, 60-second" |
| A-06 | Deactivated after issue | code or link, then `is_active=false` | Callback -> `error=AccessDenied`, no cookie | 0 sessions | A12; States "Deactivated user with valid code" |
| A-07 | Destination through code and link | `next=/statements/abc?x=1`; `next=/payments` via emailed link; link and code both usable; link at +29 / +31 min; unsafe `next` x8 (`//evil.com`, `https://`, `/\`, `/api/auth/signout`, traversal, `%2e%2e`, `/paymentsx`, CRLF); hostile `callbackUrl` typed into the callback | Lands on the destination (query kept); link lives 30 min; unsafe values never reach `callbackUrl` and land on `/`; hostile callback never produces an off-site Location (Auth.js may itself answer 400) | session cookie set | brief §5; A16, A18, A19; D3 |
| A-08 | Per-IP limits | 21 requests / 31 verifies from one IP | "Too many tries. Wait a few minutes, or use the link in the email." for any address; correct code is not burned; other IP unaffected; last `X-Forwarded-For` entry is the key | no `login_code` row for the refused request | brief §4 "rate limiting by email and IP"; A6; rules "Copy" |
| A-09 | Invitation | valid token; reused; invalid; expired; deactivated; 20 bad tokens then a good one | Valid: `{step:"code", email:<invited>}` + mail, code signs in to `/`. Others redirect to `/invite/<token>` | invitation marked accepted once; no code or mail for refusals; IP locked out after 20 bad | A17; States "Invite" |
| A-10 | Admin bootstrap | `ADMIN_EMAIL` | Code step, mail, sign-in as ADMIN | user row created with role ADMIN | A12 "Preserve existing admin ... permissions" |

## HTTP contract (http.contract.test.ts, against :3300)

| ID | Scenario | Input | Expected | Source |
|---|---|---|---|---|
| H-01 | Proxy redirect | signed-out GET `/statements/abc`, `?x=1&y=2`, `/dashboard`, `/payments`, `/pay/ref1`, `/admin/payments`, `/settings`, `/guide`, `/paymentsx`; forged `x-next-path`; traversal and encoded paths; `//evil.com`; `?q=a%26b%3Dc%23d` | 3xx to `/login?next=<encoded path+query>`; `/paymentsx` -> bare `/login`; forged header ignored; never off-site or off-area; encoded `&` `=` `#` survive as one value; `/login`, `/api/health`, `/privacy` stay public | brief §5; A18, A22 |
| H-02 | Login page `next` | `/login?next=/statements/abc` and 4 unsafe values | Hidden field only for the valid one | A19; D2 |
| H-03 | Stale session | bogus session cookie on `/statements/abc?x=1`, `/admin/payments`; forged `x-next-path`; `/login`; deactivated member's live session row | 3xx to `/login?next=<real path>` (header cannot steer it); `/login` 200 (no loop); deactivated treated as signed out | brief §5 "Handle expired sessions consistently"; A22 |
| H-04 | Callback | hand-off with `callbackUrl=/statements/<id>`; `/`; member and admin home; repeated requests; legacy-style session row; signed-in `/login?next=...`; hostile callbackUrl x5 | 302 to the destination; cookie HttpOnly + SameSite=Lax; `/` -> `/dashboard` (member) and `/admin/dashboard` (admin); old session rows still valid; signed-in visitor goes to valid `next` else home; hostile -> `/` | A16b, A18, A21; brief §5 |
| H-05 | Authorization after redirect | member follows `next=/admin/payments` (and `/admin/dashboard`, `/admin/members`, `/admin/settings`); other member's statement; unknown statement id | Admin pages 404; other member's statement shows the not-found page and none of its data (status can read 200: Next streams not-found after `loading.tsx`) | A20; brief §5 "Enforce ... statement ownership" |
| H-06 | Token over HTTP | 20 concurrent redemptions; replay; 61 s old token; deactivated user; unknown address | One cookie of 20; replay/expired refused; deactivated -> `/login/error?error=AccessDenied` (page 200), no session; unknown -> no session, no user created | brief §4 "concurrent", "replay"; A12 |
| H-07 | Auth.js POST endpoints | POST `/api/auth/signin/nodemailer`, `/signout`, `/callback/nodemailer`; stale `authjs.callback-url` cookie | 404 and no `login_code` row; stale cookie cannot choose the landing page | Approach §4.3 note on `callbackUrl`; `route.ts` comment |

## UI contract (ui.contract.test.ts, Chromium)

| ID | Scenario | Expected | Source |
|---|---|---|---|
| U-01 | Signed-out visit -> `/login?next=` -> code step -> pasted code with spaces | Heading "Check your email"; code input `autocomplete=one-time-code`, `inputmode=numeric`, focused; countdown "Send a new code in 1:00/0:5x"; "Use a different email"; lands on the statement; session cookie HttpOnly Lax | brief §4 UX list; A14, A18; M1 |
| U-02 | Wrong code | `role=alert` with the shared message; input cleared, refocused, enabled; right code then signs in to `/dashboard` | rules "Input", "Copy" |
| U-03 | Member vs deactivated vs unknown | Identical page text apart from the address; no mail for the latter two; wrong code on a stranger shows the same alert | brief §4 enumeration; A10 |
| U-04 | Change email | Back to step 1 with the address prefilled | brief §4 "Allow users to change their email address"; A14 |
| U-05 | Role home and admin `next` | Admin -> `/admin/dashboard`; member with `next=/admin/payments` ends on the not-found page; `next=//evil.com` -> `/dashboard` | A21; brief §5 |
| U-06 | Invitation | "Accept and email me a code" -> code step with the invited address, no email field -> `/dashboard`; reload -> "Already accepted" | A17; States "Invite" |
| U-07 | Sign out | Lands on `/login`; `/dashboard` then redirects to `/login?next=%2Fdashboard` | A19 (sign-out through `/login`) |

## Known deviation (informational, `followups.contract.test.ts`)

| ID | Scenario | Expected | Actual | Source |
|---|---|---|---|---|
| F-01 | 10 failed tries on two codes, then `pruneExpiredAuth` at minute 11, new code requested | Still locked until minute 15 (first failed code is under 15 min old) | `pruneExpiredAuth` deletes `login_code` rows by `expires_at` (10 min), so the failed-try history is gone from minute 10; the lock lifts early. Only the daily job calls the prune, so it needs the job to land in that 5-minute window | brief §4 "resend ... cannot circumvent overall verification attempt limits"; D4 "10 failed ... in 15 min"; rules "Invalidate = mark" |

## Not covered (needs another harness)

Real two-process races on one SQLite file (the app is one process, and each verify is one synchronous write transaction); response-time equality between known and unknown addresses; SMTP delivery against a real server (mail transport replaced or dev-printed); https cookie flags (`__Secure-`); light/dark and phone layouts (QA, not contract).
