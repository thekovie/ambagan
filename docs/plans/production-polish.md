# Production polish & reliability update

Brief (verbatim): `docs/plans/production-polish-brief.md`. Profile: lean. Branch: `feat/production-polish` (base and production branch are both `main`).

The work runs as four slices, one per session, in the brief's phase order. Decisions for all four are settled up front so later sessions don't re-open them.

| Slice | Scope | Status |
|---|---|---|
| 1 | §4 Email OTP, §5 destination preservation | Status: landed (PR #68) |
| 2 | §2 Branding, §3 metadata and social previews | Status: landed (PR #69) |
| 3 | §6 error boundaries, §7 payment mismatch confirmation, §8 ops indicators | Status: landed (PR #70) |
| 4 | §9 PWA, §10 repo housekeeping, docs, full regression and Docker build | Status: landed (PR pending) |

## Ask ledger

| # | User's words (brief) | Planned change | Slice | Status |
|---|---|---|---|---|
| A1 | "six-digit email verification code as the primary authentication method" | New `login_code` table + verify action; Auth.js still creates the session (Approach §1) | 1 | done |
| A2 | "cryptographically secure six-digit numeric codes" | `crypto.randomInt(0, 1_000_000)` padded to 6 | 1 | done |
| A3 | "10-minute expiration period" | `expires_at = now + 10m` | 1 | done |
| A4 | "maximum of five verification attempts per code" | Atomic `attempts < 5` increment-then-compare | 1 | done |
| A5 | "60-second resend cooldown" | DB check on latest `created_at` per email, same reply for unknown emails; email limiter 1/2min → 1/60s | 1 | done |
| A6 | "server-side rate limiting by email and IP address" | Existing IP limiter on request + new IP limiter on verify; DB-backed per-email failed-attempt cap | 1 | done |
| A7 | "secure, keyed verification storage rather than plaintext codes" | HMAC-SHA256 with an HKDF key from `AUTH_SECRET` (pattern in `src/server/share/token.ts`) | 1 | done |
| A8 | "Invalidate codes after successful verification" | Conditional `consumed_at` update | 1 | done |
| A9 | "Invalidate previous codes when a new code is issued" | Same transaction as the insert | 1 | done |
| A10 | "account enumeration, replay attacks, brute-force attempts, and concurrent verification attempts" | Same reply/work for unknown emails; single-use; caps; synchronous SQLite transaction | 1 | done |
| A11 | "resend requests cannot circumvent overall verification attempt limits" | Per-email failed-attempt sum across codes in a 15-minute window, in the DB | 1 | done |
| A12 | "Maintain existing account activation and invitation requirements" / "Preserve existing admin and member permissions" | `checkSignIn` gates issue; Auth.js `signIn` callback re-checks at session creation | 1 | done |
| A13 | "Never expose verification codes in application logs or administrative email logs" | Code only in mail body; `recordDirectEmail` logs subject only; no `console.*` of mail text outside the dev-without-SMTP print | 1 | done |
| A14 | UX list: "one-time-code", paste, leading zeroes, autofocus, resend countdown, wrong/expired feedback, change email, loading, no double submit, a11y, in-app browsers | Single text input (`inputMode="numeric"`, `autocomplete="one-time-code"`, `maxLength=6`), auto-submit on 6 digits, countdown, "Use a different email" (M1) | 1 | done |
| A15 | "branded OTP email using existing email templates" | `loginEmail` via `renderEmail`: code as the hero, link below as fallback | 1 | done |
| A16 | "Existing magic links may remain available as a fallback" | Same email carries the link; link keeps its 30-minute life (`config.ts:15`); email says "code expires in 10 minutes, the link works for 30" | 1 | done |
| A16b | "Preserve existing user accounts and sessions where technically feasible" | Additive migration only; `user`/`session` untouched; existing cookies keep working | 1 | done |
| A17 | "Review how invitation acceptance integrates" | Shared client `CodeStep`; invite page gets a client wrapper; `acceptInvite` returns `{step:"code", email}` (email fixed); button "Accept and email me a code" | 1 | done |
| A18 | "Preserve the original internal destination throughout authentication" | `?next=` from proxy and `requireUser/requireAdmin`; hidden field through both steps; passed as Auth.js `callbackUrl` | 1 | done |
| A19 | "Validate redirect destinations server-side" / "Prevent open-redirect" | `safeNext()` allowlist + custom Auth.js `redirect` callback that only allows same-origin relative paths | 1 | done |
| A20 | "Enforce existing authorization and statement ownership checks" | No change: destinations still run `requireUser`/`getStatementForUser` | 1 | done |
| A21 | "Default to the appropriate role-based dashboard" / "Maintain the existing role-based landing" | No `next` → `/` → `src/app/page.tsx` role ternary | 1 | done |
| A22 | "Handle expired sessions consistently" | Stale cookie hits `requireUser` → `/login?next=` via `x-next-path` header set in proxy | 1 | done |
| B1 | Branding strings (display name, tagline, site title, sign-in description, disclaimer) | `src/lib/brand.ts` built from env; applied to auth frame, login, invite, metadata, OG image, emails | 2 | done |
| B2 | "Make deployment-specific branding configurable" | `INSTANCE_OWNER` env (optional, generic when unset) | 2 | done |
| B3 | "Do not imply that the open-source project itself cannot be independently self-hosted" | Disclaimer says "This instance"; README separates project vs hosted instance | 2/4 | done |
| B4 | "Keep the disclaimer subtle but sufficiently visible" | Small muted line in the auth frame footer (M3) | 2 | done |
| C1 | Meta description text | Root metadata via `brand.ts` | 2 | done |
| C2 | "Centralize shared metadata constants" | `brand.ts` strings + root-only OG/Twitter base that pages inherit | 2 | done |
| C3 | "Correct nested metadata overrides" | Delete the `openGraph`/`twitter` overrides on `/invite/[token]` and `/s/[token]` so they inherit `og:image`/card | 2 | done |
| C4 | "Improve the existing branded 1200×630 social preview image" | Same sticker card; adds site title line + positioning chip; twitter autofills from it | 2 | done |
| C5 | "absolute metadata URLs resolve correctly to the production domain" | `metadataBase` from `APP_URL` (already) + `openGraph.url`; verify with curl on the build | 2 | done |
| C6 | "metadata assets remain publicly accessible" / "Exclude metadata assets from unnecessary proxy processing" | Matcher excludes `opengraph-image`, `icon.svg`, `apple-icon` (manifest in slice 4) | 2 | done |
| C7 | "Preserve existing search engine indexing restrictions" | Keep noindex meta + `X-Robots-Tag`; no `robots.ts` (would block preview crawlers) | 2 | done |
| C10 | "Improve page-specific titles and descriptions" | Absolute site title on `/login`; others keep template + root description | 2 | done |
| B5 | "Positioning: Private shared expense and payment management" | `brand.positioning`, shown as the OG image chip | 2 | done |
| C8 | "Never expose personal or financial information in private-link previews" | Generic copy on `/s` and `/invite`; test asserts no name/amount in their metadata | 2 | done |
| C9 | "Verify link previews on Messenger, Discord, Telegram, and iMessage" | Needs a public deploy: user step (You need to do) | 2 | planned |
| E1 | "`error.tsx` and `global-error.tsx`" with retry and dashboard actions, no stack traces | Root `error.tsx` + `global-error.tsx`, plus `(member)` and `admin` segment boundaries keeping the shell (M4); show `digest` only | 3 | done |
| E2 | "Log unexpected failures server-side" | `onRequestError` in `src/instrumentation.ts` | 3 | done |
| E3 | "uncertain payment submission outcomes without encouraging duplicate submissions" / "Preserve form data" | `PaymentForm` catches a thrown action, keeps fields, says "check History before sending again" (S3-1); `NOT_PAYABLE` copy gains "If you just sent a payment, check History" | 3 | done |
| P1 | Expected, reported, difference; waive vs overpayment; "fully settled"; reason; deliberate confirm; audit | Summary block in `ReviewActions` (M2), consequence in the armed label, audit adds `differenceMinor` + `kind` | 3 | done |
| O1 | "last successful scheduled billing run" / "last successful backup" | `lastSuccessfulRun(db, job)`; shown on a dashboard health card and in the two panels | 3 | done |
| O2 | "Highlight failed or overdue email deliveries" | Failed (7 days) + stuck (PENDING > 15 min past `nextAttemptAt`) counts, linked to the filtered notifications page | 3 | done |
| O3 | "Make existing administrative health indicators more actionable" | Each health row links to its fix page (M5) | 3 | done |
| O4 | "Review backup retention and off-server backup guidance" / "Review health monitoring" / public health endpoint | Docs review; `/api/health` stays `{status, database}` | 3/4 | done |
| W1 | Manifest, 192/512, maskable, standalone, name/description/theme | `src/app/manifest.ts` + icon routes from the coin mark | 4 | planned |
| W2 | "Do not cache authenticated pages" | No service worker | 4 | planned |
| W3 | "Verify the home-screen experience on iOS and Android" | User step on real devices | 4 | planned |
| R1 | Repo description, website URL, topics | `gh repo edit` (after asking) | 4 | planned (URL at slice 4) |
| R2 | "Configure a repository social preview image" | GitHub UI only: user step | 4 | planned |
| R3 | README + auth/deployment docs + env vars + migrations documented | Docs updated per slice | 1–4 | planned |
| T1 | §11 acceptance list | Tests per slice (Done when) | 1–4 | planned |
| X1 | "Work on a dedicated development branch and submit changes through a pull request" / "Do not merge directly into the production branch without approval" | One branch; PR shape per D8; no auto-merge into `main` | all | planned (PR per slice) |

## Today

**Auth** (session strategy `database`, `src/server/auth/config.ts:33`):
- Login request: `src/app/(auth)/login/actions.ts:18-35` → `decideLoginAttempt` (`login-attempt.ts:19-26`; IP 20/15min, email 1/2min in memory, `limits.ts:11-12`) → `signIn("nodemailer", { email, redirectTo: "/" })`.
- Auth.js mints a 64-hex token, stores `sha256(token + secret)` in `verificationToken` (`@auth/core/lib/actions/signin/send-token.js:43-66`), and our `sendVerificationRequest` (`config.ts:41-62`) mails the link only if `checkSignIn` passes (no enumeration).
- Redeem: `GET /api/auth/callback/nodemailer` hashes and deletes the row on exact match (`callback/index.js`, `@auth/drizzle-adapter/lib/sqlite.js:175-182`). A wrong token touches nothing, so a raw 6-digit token there could not be attempt-limited. That rules out simply returning a 6-digit `generateVerificationToken`.
- Credentials provider can't be used: it only issues JWT sessions (`@auth/core/lib/utils/assert.js:114-118`), and switching would lose "deactivate = immediate logout" (`config.ts:32`).
- Invite: `src/app/(auth)/invite/[token]/actions.ts:11-23` claims the invite then `signIn("nodemailer", { redirectTo: "/" })`.
- Destination is dropped at `src/proxy.ts:38` (bare `/login`), `src/server/auth/session.ts:23,30` (bare `redirect("/login")`), and both `redirectTo: "/"` calls.
- Email CTAs: statements and reminders → `/statements/<id>` (`src/server/email/notify.ts:144,185`); payment received → `/payments`; admin → `/admin/payments` (`notification-copy.ts:155,186`); details changed → `/dashboard`.
- Auth mail is sent direct, never queued; `recordDirectEmail` stores subject only (`queue.ts:126-147`). Dev without SMTP prints the whole mail text (`transport.ts:42`).
- e2e signs in by reading the link from the SMTP sink (`e2e/happy-path.spec.ts:19-26`, `e2e/mail.ts:56-74`).

**Branding / metadata**: root metadata `src/app/layout.tsx:13-33` (title "ambagan · split it, settle it", no `og:image`, no `openGraph.url`); `opengraph-image.tsx` exists; `/invite/[token]/page.tsx:8-13` and `/s/[token]/layout.tsx:6-14` set their own `openGraph`/`twitter`, which Next merges shallowly, so they lose `og:image`, `siteName` and the large card. Auth copy in `src/components/auth/auth-frame.tsx:16-24`. Email footer `email-frame.ts:93,104`. No `robots.ts`, no manifest. Proxy matcher `src/proxy.ts:53` doesn't exclude metadata assets (they're reachable, just processed).

**Errors**: no `error.tsx`/`global-error.tsx` anywhere. Next 16 boundaries receive `{ error, retry }` (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/error.md`). `PaymentForm` keeps fields in `useState` (`payment-form.tsx:66-75`) but a thrown action unmounts it. Double submit is already blocked server-side (`submit.ts:41,51-70`).

**Payment mismatch**: `admin/payments/page.tsx:59-85` shows "Statement owes" / "Member says they sent"; `review-actions.tsx:27-62` requires a note and arms "Sure? Mark paid"; `verify.ts:58-97` marks PAID and audits both amounts.

**Ops**: `job_run` table records every run (`schema.ts:317-329`, `runner.ts:53-83`); statements page shows last 5 daily runs, settings shows only the latest backup run; `email_log` has FAILED/PENDING with `nextAttemptAt`. Dashboard has no health signal. `/api/health` returns `{status, database}` only.

## Approach

**§4 OTP — own code table, Auth.js still makes the session.**
1. *Request* (`requestLoginCode` action, replaces `requestLoginLink`): validate email + `next`, IP limiter, then `signIn("nodemailer", { email, redirectTo: next ?? "/", redirect: false })`. Inside `sendVerificationRequest`, after `checkSignIn`: if the email's latest code is younger than 60s, send nothing; otherwise in one transaction invalidate the email's open codes and insert `{ email, code_hash: HMAC(code), expires_at: +10m, attempts: 0 }`, then mail code + link. The action returns `{ step: "code", email, next, resendAt }` for every valid email, known or not.
2. *Verify* (`verifyLoginCode` action, public): validate `^\d{6}$`, IP limiter (30 per 15 min), then in one synchronous transaction: refuse if the email's failed attempts in the last 15 min ≥ 10; `UPDATE … SET attempts = attempts + 1 WHERE <latest open code for email> AND attempts < 5 AND expires_at > now RETURNING`; `timingSafeEqual` the HMACs; on match set `consumed_at`. Unknown emails run the same HMAC and get the same "That code didn't work" reply.
3. *Hand-off*: on success, mint a 256-bit token, insert `verificationToken { identifier: email, token: sha256hex(token + AUTH_SECRET), expires: +60s }` and return `{ step: "done", url }` with `url = /api/auth/callback/nodemailer?token=…&email=…&callbackUrl=<safeNext(next) ?? "/">` (always pass `callbackUrl`, or Auth.js falls back to a stale `authjs.callback-url` cookie). The client does `window.location.assign(url)`: a real browser GET, so Auth.js sets the cookie itself. Auth.js re-runs the `signIn` callback (deactivated → AccessDenied), sets `emailVerified`, creates the DB session. **Never `redirect()` to the callback from a server action**: Next fetches same-host redirect targets server-side (`next/dist/server/app-render/action-handler.js:241-337`), which would burn the token and drop the `Set-Cookie`. The token is 256-bit, 60-second, single-use: the same exposure as the emailed link. The code step therefore needs JS (the login form already does).
   - Set `secret: env.AUTH_SECRET` explicitly in `buildConfig` (Auth.js otherwise uses an array that `AUTH_SECRET_1..3` can prepend to, `@auth/core/lib/utils/env.js:28-37`) and hash with that same value.
   - Pinned by a test that runs the real `handlers.GET` callback against the test DB and asserts a session cookie + 302 to `callbackUrl`, not one that recomputes sha256.
4. Prune `login_code` in `pruneExpiredAuth`; delete a person's rows in `members/erase.ts`; strip the table from backups next to `session`/`verificationToken` (`src/server/backup/backup.ts:131`).

Slice 1 rules the implementer must not guess (from plan-critic):
- **Decoy rows**: on request, every syntactically valid email gets a `login_code` row (checked + inserted in one sync transaction); mail goes out only when `checkSignIn` passes. Attempts, caps, cooldown and every reply are then identical for known and unknown addresses.
- **Invalidate = mark**, never delete (`invalidated_at`), so the per-email 15-minute failed sum survives resends. Failed = `attempts − (consumed_at ? 1 : 0)`.
- **Latest open code** = `consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > now ORDER BY created_at DESC LIMIT 1`.
- **Cooldown** reads the latest row in any state; a sign-in, sign-out, sign-in within 60s sends no new mail (accepted; the countdown shows it).
- **Drop `loginEmailLimiter`**: the DB cooldown is authoritative; `decideLoginAttempt` keeps only the IP check; a within-cooldown request returns the same `{ step: "code", resendAt }` as a fresh one (replaces the `QUIET_SKIP` redirect at `login/actions.ts:30`). Update `tests/login-attempt.test.ts` and the `limits.ts`/`login-attempt.ts` comments.
- **`/login/sent` is deleted** (unreachable: nothing redirects there any more); `pages.verifyRequest` points at `/login`.
- **Input**: server strips whitespace and non-digits before `^\d{6}$`. Client: wrong code clears and refocuses the input, error in `role="alert"`; focus moves to the input when step 2 appears.
- **Copy**: step 1 button "Email me a code"; page body "We'll email you a 6-digit code."; step 2 heading "Check your email", body "We sent a 6-digit code to {email}."; wrong/expired/used/capped all read "That code didn't work or has expired. Check it, or send a new one."; rate limited: "Too many tries. Wait a few minutes, or use the link in the email."
- **Email subject** is fixed, "Your ambagan sign-in code", with no digits; a test asserts the logged subject and `lastError` never contain the code.
- Verify stays in `login/actions.ts` (already in `PUBLIC_ACTION_FILES`), so `authz-guard` needs no change unless a new file is added.

Rejected: `adapter.createSession` + hand-set cookie. It skips the hop but re-implements Auth.js cookie naming, `emailVerified` and the signIn re-check; it is effectively a parallel session path.

**§5 destination.** `safeNext(raw)` in `src/server/auth/safe-next.ts`: one leading `/`, not `//` or `/\`, no scheme, no control chars, no `.`/`..` segment (including `%2e`/`%2f`/`%5c` forms), max 512 chars, fragment stripped, and the path must match a `SIGNED_IN_PREFIXES` entry on a segment boundary (`p === prefix || p.startsWith(prefix + "/")`). The list moves to a shared module; the proxy keeps its own looser `startsWith`. Proxy appends `?next=<path+search>` and overwrites any client-sent `x-next-path` request header; `requireUser`/`requireAdmin` read it for `redirect("/login?next=…")`. `login/page.tsx` sends an already-signed-in visitor to a valid `next`. Custom Auth.js `redirect({url, baseUrl})`: parse `new URL(url, baseUrl)`; other origin → `baseUrl + "/"`; exactly `/login` allowed (sign-out uses it, `src/app/actions/sign-out.ts:7`); otherwise `baseUrl + (safeNext(path + search) ?? "/")`. Absolute same-origin URLs arrive here too (the emailed link's `callbackUrl`). Rejected: storing `next` in a cookie (extra state; a hidden field already survives both steps).

**§2/§3 branding & metadata.** `src/lib/brand.ts` reads optional `INSTANCE_OWNER` (via `getEnv`) and exports the strings plus `baseOpenGraph`/`baseTwitter`. Pages that override OG spread the base. Rejected: branding in the database with a settings screen (migration + UI for a single-owner value).

**§6 errors.** Root `error.tsx` + `global-error.tsx`, plus `(member)/error.tsx` and `admin/error.tsx` so the dock survives; one shared `ErrorView` modelled on `not-found-view.tsx`. `onRequestError` logs route, digest and message.

**§7 mismatch.** Compute `difference = submitted − expected` in `ReviewActions`; summary block + consequence in `confirmLabel`; add `differenceMinor` and `kind` (`WAIVED_SHORTFALL` | `ACCEPTED_OVERPAYMENT`) to the audit metadata. No change to settlement math.

**§8 ops.** `lastSuccessfulRun(db, job)` in `runner.ts`; `emailHealth(db, now)` next to `emailCounts`; pure `opsHealth(...)` decides ok/stale/failing (stale after 26h for billing and backup); `OpsHealthCard` on the admin dashboard.

**§9 PWA.** `src/app/manifest.ts`, icon routes (192, 512, maskable 512 with 20% padding) built like `apple-icon.tsx`; `viewportFit: "cover"`, `appleWebApp`. No service worker.

## Reuse

- `checkSignIn` (`access.ts:18-40`), `decideLoginAttempt`/limiters (`login-attempt.ts`, `rate-limit.ts`), `clientIp`.
- HKDF + HMAC pattern from `src/server/share/token.ts`; conditional single-use update pattern from `acceptInvitation` (`invitations.ts:51-56`).
- `renderEmail` (`email-frame.ts:50-60`) for the code email; `recordDirectEmail` unchanged.
- `AuthFrame` for the code step; `Input`, `Button`, `useFocusFirstError`.
- `not-found-view.tsx` layout for `ErrorView`; `ConfirmButton` unchanged (only `confirmLabel` varies); `formatMinor`.
- `listJobRuns`/`job_run`, `emailCounts`, the existing notifications status filter (`notifications/page.tsx:49`).
- `apple-icon.tsx` + `LOGO_SLICES` for PWA icons; `tests/helpers/db.ts` for DB tests; `tests/sign-in-landing.test.ts` source-regex pattern for metadata asserts.

Slice 1 copy siblings to update: `src/app/privacy/page.tsx:75,134` (add a sign-in codes retention row), `src/app/admin/notifications/page.tsx:20,41`, `src/lib/login-error.ts`, `login/page.tsx`, `invite/[token]/page.tsx`, `docs/authentication.md`, `docs/email.md`, `README.md:20,38,113`, `tests/auth-email.test.ts`.

## Not doing

- No password, no Credentials provider, no new auth provider, no JWT sessions, no new dependency.
- No partial payments, credits, or settlement changes.
- No service worker or offline cache.
- No DB-stored branding, no admin branding screen.
- No change to `/api/health`'s public shape; no external monitoring service.
- No redesign: existing tokens, components and layouts only.
- Member's "payment approved" email wording stays as is (mismatch wording is admin-side only).
- Invalidating outstanding magic links when a new code is issued (Auth.js writes them concurrently; links are 256-bit and expire in 10 min).

## States

**Slice 1**
- Login step 1: default, invalid email (inline error), too many requests, sending (button busy, disabled).
- Login step 2 (code): default (input focused, countdown "Send a new code in 0:59"), resend available, submitting (input disabled, "Checking…"), wrong code ("That code didn't work. Check it and try again."), expired/used/too many attempts ("That code has expired or was used too many times. Send a new one."), rate-limited, "Use a different email" back to step 1 with the email prefilled.
- With `?next=` (e.g. `/statements/abc`): lands there; invalid `next` (`//evil.com`, `/api/x`, `https://x`) lands on role home.
- Magic link from the same email: still signs in; carries `next`.
- Invite: accept → code step with the invited email fixed → role home.
- Deactivated user with valid code → `/login/error?error=AccessDenied`.
- Invite: reload after accepting shows the existing "Already accepted → Go to sign in".
- Phone 390 and desktop 1280; light and dark.

**Slices 2–4**: auth frame with disclaimer (phone/desktop, light/dark); OG image; `/invite` and `/s` previews (curl); error boundary in root, member and admin shells (phone/desktop, light/dark); payment form after a thrown submit; mismatch shortfall, overpayment, armed state; health card all-ok, stale backup, failed emails, never-run (fresh install); manifest + icons; installed standalone launch.

## Decisions

Settled 2026-12-18 (user answers via AskUserQuestion unless marked "fact").

- **D1 OTP architecture** (fact, plan-critic): own `login_code` table + hand-off to the unmodified Auth.js callback via a client `window.location.assign`. Direct `adapter.createSession` rejected as a parallel session path.
- **D2 Code step placement** (assumption): same `/login` page switches to a code step; email and `next` live in component state + hidden fields, never the URL.
- **D3 Email contents** (assumption): code as the hero, magic link below as fallback; code 10 min, link keeps 30 min.
- **D4 Per-email lockout**: 10 failed attempts across all codes in 15 min blocks codes for that email for the window; the link still works. DB-backed.
- **D5 Owner identity**: optional `INSTANCE_OWNER`. Unset → generic copy ("A private ambagan instance for friends and invited members"); production sets `INSTANCE_OWNER=Kovie`.
- **D6 Disclaimer wording**: neutral: "This instance of ambagan is privately managed by {owner} for friends and invited members. Public registration and the creation of independent groups are not available." (departs from the brief's "for his friends", approved).
- **D7 Mobile scope**: responsive + native feel: add `-webkit-tap-highlight-color: transparent`, gate `.dock-item:hover` (`globals.css:427-430`) in `@media (hover: hover)`, `viewportFit: "cover"` (slice 4, with PWA).
- **D8 PR shape**: one PR per slice into `main`, squash-merged. Updated at slice 1 land (user, 2026-12-18): auto-merge is armed, so a PR merges once CI is green.
- **D9 Production URL**: user gives it at slice 4.
- **D10 Next.js security upgrade** (dev server warns 16.4.2 is vulnerable): separate branch + PR before slice 1, out of this brief's scope, merged on approval.

## Mockups (text sketch)

**M1 Login — code step (phone)**. Slice 1 leaves `AuthFrame` as it is today: the tagline and the disclaimer lines in this sketch arrive in slice 2.
```
┌───────────────────────────────┐
│  (coin) ambagan               │
│  Split it, settle it.         │
│                               │
│  Check your email             │
│  We sent a 6-digit code to    │
│  ana@example.com              │
│                               │
│  Code                         │
│  [ 0 4 2 9 1 7          ]     │  ← one input, numeric, one-time-code
│  (error line, if any)         │
│                               │
│  [      Sign in       ]       │  ← auto-submits at 6 digits
│                               │
│  Send a new code in 0:42      │  ← becomes a link at 0:00
│  Use a different email        │
│                               │
│  The email also has a link    │
│  if you'd rather tap it.      │
│ ───────────────────────────── │
│  This instance of ambagan is  │  ← M3 disclaimer, muted, small
│  privately managed by …       │
│  Privacy                      │
└───────────────────────────────┘
```

**M2 Admin payments — mismatch (shortfall)**
```
Ana · Netflix (Dec)
 Expected        ₱250.00
 Reported        ₱200.00
 Difference      ₱50.00 short
 ┌────────────────────────────────────────────┐
 │ Approving waives the ₱50.00 shortfall and   │
 │ marks this statement fully settled. Nothing │
 │ is carried over.                            │
 └────────────────────────────────────────────┘
 Why accept a different amount? [______________]
 [ Money arrived: approve ]  → armed: [ Sure? Waive ₱50.00 and mark paid ]
```
Overpayment: "Difference ₱20.00 over" / "Approving accepts ₱20.00 more than owed and marks this statement fully settled. The extra isn't tracked as credit." / armed "Sure? Accept ₱20.00 extra and mark paid".

**M3 Auth frame footer**: existing privacy link row gains one muted `text-sm` line above it with the disclaimer (D5/D6 wording). Sign-in body text becomes the brief's sign-in description.

**M4 Error boundary (inside shell)**
```
 (coin, tilted)
 Something went wrong
 This page didn't load. Your data is safe. Try again, or head home.
 [ Try again ]  [ Go to dashboard ]
 Reference: a1b2c3d4   ← digest only, when present
```
Global error: same copy, inline-styled, own `<html>`.

**M5 Admin dashboard — health card** (below the stat tiles)
```
 System health
 ✓ Billing run    Last OK today 08:01
 ⚠ Backups        Last OK 3 days ago  → Back up now (Settings)
 ✕ Emails         2 failed this week  → Review (Notifications, filtered)
```
Status shown by icon + word, never colour alone (DESIGN.md).

## Assumptions

- Code input is one `<input>` (not six boxes): best paste/autofill and screen-reader behaviour.
- The code is checked against the email's latest open code only (older ones are invalidated anyway).
- The 60s cooldown reply is identical for known and unknown emails; the UI just shows the countdown.
- The dev-mode console mail print (`transport.ts:42`) keeps printing the code: without SMTP it is the only way to sign in locally. It is dev-only (production requires SMTP, `src/env.ts`) and documented as such.
- Health thresholds: billing and backup stale after 26h; an email is stuck when PENDING more than 15 min past `nextAttemptAt`; "failed" counts the last 7 days.
- OG/share pages keep generic copy; the owner's name may appear (it's the instance identity, not the recipient's).
- `twitter-image` reuses the OG image.
- Repo social preview image is the generated OG PNG, uploaded by you in GitHub settings.

## Done when

**Automated** (each slice): `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm e2e` (runs the production standalone build).
- Slice 1 new tests: deactivated user with a valid code → AccessDenied; invite → code → session; session cookie persists across requests; stale cookie on `requireUser` → `/login?next=`; backup excludes `login_code`; `tests/login-code.test.ts` (generation format incl. leading zero, HMAC storage, expiry, 5-attempt cap, consume once, replay refused, new code invalidates old, cooldown, per-email cap across resends, unknown email same reply, concurrent verify only one wins); `tests/safe-next.test.ts` (open-redirect vectors); Auth.js hash-format test; updated `auth-email`, `login-attempt`, `sign-in-landing`, `authz-guard`; e2e signs in by code, then with `?next=/statements/<id>` lands there, plus the magic link once. Each e2e sign-in scenario uses a distinct member (or back-dates `login_code`) because of the 60s cooldown; `e2e/mail.ts` gets `codeIn(mail)`; subject regex `/sign-in code/i`; total verify calls stay under the IP limit.
- Slice 2: metadata tests (root + invite + share have `og:image`, no PII), env tests, proxy matcher test.
- Slice 3: `opsHealth` unit tests, mismatch copy test, verify audit metadata test, error boundary renders without `error.message`.
- Slice 4: manifest test; `docker build` and container start with `/api/health` 200.

**Manual**: the States list at phone and desktop, light and dark; paste a code from the Mail app on iOS; link previews on Messenger, Discord, Telegram, iMessage; install to home screen on iOS and Android.

## Skills

- `security-review` (implementer + reviewer, slice 1): auth, rate limits, redirects.
- `frontend-a11y`, `mobile-native` (slices 1–4 UI): OTP input, focus, live regions; tap highlight, viewport-fit.
- `database-migrations` (slice 1): additive `login_code` migration 0005.
- Project guides: `DESIGN.md` (tokens, sticker style, status by word+icon), `PRODUCT.md` (honest payment copy, phone-first), `AGENTS.md` (read `node_modules/next/dist/docs/` first).

## You need to do

- [x] Approve and merge the Next.js security-upgrade PR (D10): merged as #67.
- [ ] After slice 1 deploys: migration `0005` runs automatically on start (`src/server/db/client.ts`); take a backup first.
- [ ] Set `INSTANCE_OWNER=Kovie` in production env (slice 2).
- [ ] Check link previews on Messenger, Discord, Telegram, iMessage after slice 2 deploys.
- [ ] Install to home screen on an iPhone and an Android phone after slice 4 deploys.
- [ ] Upload the repository social preview image in GitHub → Settings (slice 4).

## Baseline

`.shots/before/` (captured at kickoff, before any edit).

## Slice 2 — Branding, metadata and social previews

Status: landed (PR #69)

Branch `feat/branding-metadata` from `main` at `d5236b8`. Ask-ledger rows B1–B4, C1–C9 (above). Decisions D5, D6, D7 apply.

### Today (re-cited after slice 1)

- Root metadata is a static object at `src/app/layout.tsx:13-26`: `TITLE "ambagan · split it, settle it"`, old description, template `"%s · ambagan"`, `robots` noindex, `openGraph`/`twitter` with no `url` and no image key. `metadataBase` from `process.env.APP_URL` (`:18`). `viewport` at `:28-33` (theme colours only). The layout calls `headers()`, so every page is dynamic.
- `AuthFrame` (`src/components/auth/auth-frame.tsx:16-24`): lowercase tagline `split it, settle it.`, old description, footer = Privacy link only. Rendered only via `src/app/(auth)/layout.tsx:5`: `/login`, `/login/error`, `/invite/[token]`.
- `/invite/[token]/page.tsx:8-13` and `/s/[token]/layout.tsx:6-14` hand-write `openGraph`/`twitter`; Next replaces them shallowly, so both lose `og:image`, `siteName`, `locale` and `summary_large_image` (baseline `metadata.txt` confirms `twitter:card=summary`, no `og:image`). Neither leaks a name or amount today.
- `/` redirects to `/login`, so a shared bare-domain link previews as "Sign in · ambagan".
- OG image `src/app/opengraph-image.tsx`: sticker card, coin + `ambagan` + lowercase tagline, no font loaded, prerendered at build. No `twitter-image`, no `robots.ts`.
- Emails: one renderer, `src/server/email/email-frame.ts:98,110` print "Split it, settle it."; invitation copy at `auth-templates.ts:28,33`; notification footnote `notification-email.ts:39`.
- Env: zod schema `src/env.ts:3-25`, `getEnv()` throws without `AUTH_SECRET`/`APP_URL`/`ADMIN_EMAIL` and must not run at module scope (Docker build stage has no env, `Dockerfile:14-18`).
- Proxy matcher `src/proxy.ts:57-60` runs metadata routes through CSP/nonce work; no unit test of the matcher.
- Mobile baseline: viewport default OK; `themeColor` OK; `dvh` shells OK; inputs ≥16px OK; `-webkit-tap-highlight-color` **missing**; `.dock-item:hover` (`globals.css:427-430`) **ungated**; `viewportFit: "cover"` missing (slice 4 per D7).
- Tests that pin copy: `tests/auth-email.test.ts:64-65` (tagline in mail). e2e copy anchors to keep: "Email me a code", "Check your email", "Accept and email me a code", "Hi Ana, you're in".

### Approach

1. **`src/lib/brand.ts`**: pure `getBrand(env = process.env)` reads `INSTANCE_OWNER` at call time (trimmed; empty = unset) and returns `{ name, tagline, positioning, siteTitle, description, signInDescription, disclaimer, owner }`. Never `getEnv()` at module scope (Docker build stage has no env). `INSTANCE_OWNER: z.string().trim().max(40).optional()` in `src/env.ts` is validation (fails fast at boot) and docs only. Documented in `.env.example`, README env table, `docs/deployment.md`.
2. **Strings** (owner set → brief verbatim; unset → generic):
   | Key | `INSTANCE_OWNER=Kovie` | unset |
   |---|---|---|
   | tagline | Split it, settle it. (S2-3) | same |
   | positioning | Private shared expense and payment management | same |
   | siteTitle | Ambagan — Kovie's Shared Expense & Payment Tracker | Ambagan — Shared Expense & Payment Tracker |
   | signInDescription | A little space for Kovie and friends to split bills, share expenses, and settle payments. | A little space for friends to split bills, share expenses, and settle payments. |
   | description (meta) | A private, invitation-only platform managed by Kovie for splitting group expenses, tracking shared subscriptions, and settling payments among friends. | A private, invitation-only platform for splitting group expenses, tracking shared subscriptions, and settling payments among friends. |
   | disclaimer | This instance of ambagan is privately managed by Kovie for friends and invited members. Public registration and the creation of independent groups are not available. (D6) | A private ambagan instance for friends and invited members. Public registration and the creation of independent groups are not available. (D5) |
3. **Root layout**: `generateMetadata()` from `getBrand()`: `title { default: siteTitle, template: "%s · ambagan" }`, `description`, `applicationName`, `robots` unchanged. `openGraph` carries only `type: "website"`, `siteName: "ambagan"`, `locale: "en_PH"`, `url: "/"`; `twitter` only `card: "summary_large_image"`. No title/description in either: Next fills og/twitter title and description from each page's own `title`/`description` (`metadata-resolution-primitives.js:377-420`) and the root file-based image from `opengraph-image` (`:92-122`).
4. **Overrides** (C3): delete the hand-written `openGraph`/`twitter` from `invite/[token]/page.tsx:11-12` and `s/[token]/layout.tsx:10-11`; keep static `title`/`description` (generic, C8) and `/s`'s `robots`/`referrer`. A child `openGraph` key replaces the parent's whole object, which is why they lose `og:image` today; with no key they inherit image, siteName, card and `og:url` = site root (keeps the token out). `/login`: `title: { absolute: siteTitle }`, so a bare-domain link previews with the site title and `og:title` matches.
5. **AuthFrame**: tagline → "Split it, settle it."; the old line at `:17` is replaced by `signInDescription`; footer gains the disclaimer as a muted `text-sm` paragraph, `max-w-[42ch] mx-auto`, no hyphenation, above the Privacy link (M3'). The bottom mint blob (`auth-frame.tsx:11`) passes behind it: measure contrast in light and dark; under 4.5:1 → give the paragraph the Privacy link's `bg-background` rounded treatment. Affects `/login` (both steps), `/login/error`, `/invite`.
6. **OG image** (C4, M6): same sticker card; tagline capitalised (S2-3); adds `siteTitle` at 34px in a text column capped at 560px (wraps to two lines) and a `positioning` chip (white pill, 4px ink border, 26px bold text, 10×22 padding). `alt` = `"ambagan: Split it, settle it. " + siteTitle`. Per S2-1a, `export const dynamic = "force-dynamic"` and `getBrand()` at request time; `og:image` URL becomes plain `/opengraph-image` (no hash). No `twitter-image` file: Twitter autofills from `openGraph.images` (baseline `metadata.txt` already shows `twitter:image`).
7. **Emails** per S2-2. `email-frame.ts:98,110` already say "Split it, settle it."; read it from `brand.ts` only for C2 centralisation (one import).
8. **No `robots.ts`** (C7 revised): a blanket `disallow` would stop preview crawlers that honour robots.txt (Twitterbot, Slack) and hide the noindex tags. Indexing restrictions stay: root `robots` noindex meta, `/s` nocache, `X-Robots-Tag` on `/s` and `/invite` (`next.config.ts:5-8,41-42`).
9. **Proxy matcher** (C6): `"/((?!_next/static|_next/image|ocr/|favicon.ico|icon.svg|apple-icon|opengraph-image).*)"`. Excluded routes lose the CSP header/nonce; fine, they return images. Test with `unstable_doesProxyMatch({ config, url })` from `next/experimental/testing/server` (`proxy.md:732-745`): false for `/opengraph-image`, `/apple-icon`, `/icon.svg`; true for `/login`, `/invite/x`, `/s/x`, `/privacy`. `manifest.webmanifest` is added in slice 4 with the manifest.
10. **Mobile (D7)**: `-webkit-tap-highlight-color: transparent` in the base `html` rule (`globals.css:149-158`); wrap `.dock-item:hover` (`:427-430`) in `@media (hover: hover)`. `viewportFit` stays in slice 4.
11. **C10 page titles**: every page already has a title (17 pages); this slice adds only the absolute site title on `/login`. Signed-in pages inherit the root description (private, noindex).

Rejected: hard-coding Kovie's strings (violates B2); `NEXT_PUBLIC_` env (bakes at build, leaks nothing but freezes the value).

### Reuse

`LOGO_SLICES`/`LOGO_HEX` from `logo-mark.tsx` (OG image); `parseEnv` test pattern in `src/env.test.ts`; `Wordmark`; `renderEmail` unchanged except tagline source; Next's own og/twitter inheritance instead of a hand-built base object.

### Not doing

No font loading in the OG image; no `robots.ts`; no `twitter-image` file; no new metadata per member page beyond the template; no sitemap; no manifest (slice 4); no README rewrite beyond the new env var row and the project-vs-instance note (B3; full docs pass in slice 4); no change to email subjects or e2e copy anchors.

### States

- Auth frame (`/login` step 1, step 2, `/login/error`, `/invite` valid + invalid) with owner set and unset; phone 390 / desktop 1280; light and dark. Phone is ~7 lines taller: code step and invite valid included at 390.
- OG image (owner set; unset if S2-1 makes it dynamic).
- Metadata via curl for `/`, `/login`, `/invite/<t>`, `/s/<t>`: every page has `og:image`, `twitter:card=summary_large_image`, `og:url` absolute on `APP_URL`; `/invite` and `/s` contain no name or amount.
- Dock on touch: no sticky hover (manual on phone).

### Mockups (text sketch)

**M3' Auth frame, login step 1 (phone)**
```
┌───────────────────────────────┐
│        (coin) ambagan         │
│     Split it, settle it.      │
│  A little space for Kovie and │
│  friends to split bills,      │
│  share expenses, and settle   │
│  payments.                    │
│ ┌───────────────────────────┐ │
│ │ Sign in                   │ │
│ │ Use the email you were…   │ │
│ │ [ email               ]   │ │
│ │ [   Email me a code   ]   │ │
│ └───────────────────────────┘ │
│  This instance of ambagan is  │  ← muted text-sm, centred, max ~42ch
│  privately managed by Kovie   │
│  for friends and invited      │
│  members. Public registration │
│  and the creation of          │
│  independent groups are not   │
│  available.                   │
│        ( Privacy policy )     │
└───────────────────────────────┘
```

**M6 OG image (1200×630)**
```
┌──────────────────────────────────────────────┐
│  ┌────────────────────────────────────────┐  │
│  │ (coin)  ambagan                        │  │
│  │         Split it, settle it.           │  │
│  │                                        │  │
│  │ Ambagan — Kovie's Shared Expense &     │  │
│  │ Payment Tracker                        │  │
│  │ ( Private shared expense and payment   │  │  ← positioning chip, white pill,
│  │   management )                         │  │    ink border
│  └────────────────────────────────────────┘  │
└──────────────────────────────────────────────┘
```

### Decisions

Answered 2026-12-18 via AskUserQuestion: **S2-1 = (a) dynamic with owner**; **S2-2 = (a) invitation email only**; **S2-3 = (1) capitalise**; **M3' matches**.

- **S2-1 OG image owner**: (a) render `siteTitle` with the owner, `dynamic = "force-dynamic"` (generated per crawl, small cost) — recommended: the build has no env (`Dockerfile:14-18`), so a static image can never show the owner, and B1 asks for consistent messaging in social previews; (b) static generic image, no owner.
- **S2-2 Email scope** ("relevant email templates"). The invitation email already names the inviter (`auth-templates.ts:27-33`); that sentence stays as is in every option.
  - (a) Invitation email only: a second paragraph with `brand.disclaimer` verbatim (owner set → D6 text; unset → D5 text). Inviter set/unset is unaffected. Recommended: it's the one email a newcomer receives, and the disclaimer string already covers both owner cases.
  - (b) (a) plus the disclaimer as an extra footer line on every email.
  - (c) No email copy change beyond the tagline.
- **S2-3 Tagline case**: brief's Updated Branding types "Tagline: Split it, settle it.", but also says "Preserve the existing logo, tagline"; web is lowercase today (`auth-frame.tsx:16`, `opengraph-image.tsx:35`), emails capitalised. (1) Capitalise on auth frame + OG image, wordmark stays lowercase — recommended; (2) keep lowercase on the web.

### Assumptions

- D7 tap-highlight and hover gating land in this slice (first UI slice since D7; slice 1 didn't do them).
- `/login` uses the absolute site title; other pages keep `"%s · ambagan"`.
- Invite page body copy (`invite/[token]/page.tsx:28`) is unchanged; the disclaimer reaches it through AuthFrame.
- Plan-critic (2026-12-18) removed `robots.ts`, `twitter-image` and the spread-base approach (false premise: a child `openGraph` without `images` still drops the root image).
- The disclaimer drops "his" (D6) and is not linked to anything.

### Done when

- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm e2e`.
- New tests: `tests/brand.test.ts` (owner set/unset/blank strings); `src/env.test.ts` `INSTANCE_OWNER` cases (unset, trimmed, blank, >40 rejected); metadata test (`/invite` page and `/s` layout `metadata` have no `openGraph`/`twitter` key and no name/amount; root `generateMetadata` has `card: summary_large_image`, `url: "/"`); proxy matcher test via `unstable_doesProxyMatch`; updated `tests/auth-email.test.ts` (S2-2).
- curl on the production build: `og:image`, `twitter:image`, absolute `og:url` on every page in States.
- Manual: States list via shots; link previews after deploy (You need to do).

### Skills

`frontend-a11y` (muted disclaimer contrast ≥4.5:1), `mobile-native` (tap highlight, hover), `security-review` (C8 no PII), project `DESIGN.md`/`PRODUCT.md`, `AGENTS.md` (Next docs: `generate-metadata.md`, `opengraph-image.md`, `robots.md`, `proxy.md`).

### You need to do (slice 2)

- [ ] Set `INSTANCE_OWNER=Kovie` in production env.
- [ ] After deploy, check link previews on Messenger, Discord, Telegram, iMessage.
- [ ] Before or right after deploy: `curl -I <APP_URL>/opengraph-image/og` on the container returns 200 image/png (force-dynamic route untested in standalone).
- [x] PR #67 merged (Next 16.4.6).

Follow-ups: `.shots/follow-ups.md`. Follow-up 1 done: OG alt now comes from `generateImageMetadata` (owner included), so the image URL is `/opengraph-image/og`.

### Baseline

`.shots/before/` (2026-12-18): login email/code (390, 1280, dark), invite valid/invalid, share, `og-image.png`, `metadata.txt`. Tokens via admin UI with dev console codes; scripts in the session scratchpad.

## Slice 3 — Error boundaries, payment mismatch, ops indicators

Status: landed (PR #70)

Branch `feat/reliability` from `main` at `cf97fc6`. Ask-ledger rows E1–E3, P1, O1–O5 (O5 added below). Decisions D7, D8 apply. Next 16.4.6 docs read: `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/error.md`, `instrumentation.md`.

### Ask ledger additions (brief §6–§8, verbatim)

| # | User's words (brief) | Planned change | Status |
|---|---|---|---|
| E4 | "Display understandable error messages" / "Preserve the existing visual identity and theme" | M4 copy, coin, `candy` button; digest only, never `error.message` | done |
| O5 | "Ensure operational failures are logged appropriately" | `onRequestError` logs every uncaught render/action/route error; runner/scheduler `console.error` lines gain the stack | done |
| O4' | "Review health monitoring for background job failures" | Health card is the monitor (admin-only); `/api/health` unchanged; documented in `docs/deployment.md` | done |

### Today (re-cited after slices 1–2)

- No `error.tsx`, `global-error.tsx` or `onRequestError` anywhere. `src/instrumentation.ts` exports only `register()` (Node-only, imports `instrumentation-node.ts`). Uncaught render/action errors are logged by nobody; job errors log message only (`runner.ts:72`, `scheduler.ts:31`).
- Shells: `(member)/layout.tsx:6-12` and `admin/layout.tsx:8-19` render `AppShell` (`components/shell/app-shell.tsx:24-57`, dock inside). `/s/[token]/layout.tsx:17-35` has no shell. `HOME` targets in `components/shell/nav.ts:57`. `NotFoundView` (`components/not-found-view.tsx:22-47`, `inShell` prop) is used by the three `not-found.tsx` files.
- Next 16.4.6 boundary props: `{ error: unknown, retry, reset }`; `retry()` re-fetches (stable since 16.3), `reset()` does not. `global-error` replaces the root layout: own `<html>/<body>`, no globals/fonts/theme class, cannot read the CSP nonce (`lib/csp.ts:19-23` allows inline styles, not inline scripts).
- `PaymentForm` (`(member)/pay/[statementId]/payment-form.tsx:58` `useActionState(submit, {})`; fields controlled `:67-75`; error line `:244-248`). Used by `/pay/[statementId]` and `/s/[token]/page.tsx:93`. A thrown action unmounts it into the nearest boundary and loses every field. Server guard (`server/payments/submit.ts:41`): a re-send after a real success returns `NOT_PAYABLE` ("This statement isn't waiting for a payment any more…", `form-data.ts:14`); DB partial unique indexes back it (`schema.ts:287-291`).
- Mismatch: `admin/payments/page.tsx:59-85` shows "Statement owes" / "Member says they sent" cards + "The amounts differ…" warning; `ReviewActions` (`review-actions.tsx:27-62`) gets only `paymentId`, `memberName`, `amountMatches`. Note input `required`, 3–200 chars. `ConfirmButton` arms "Money arrived: approve" → "Sure? Mark paid" (`e2e/happy-path.spec.ts:189,290` pin both for the matching flow). `approvePayment` (`server/payments/verify.ts:39-101`): expected = `statement.outstandingMinor` (no partials, so the full amount); sets PAID with outstanding 0; audit metadata `{ statementId, reference, amountMinor, expectedMinor, adjustment }` (`:85-97`), read by nothing. Server fallback copy `admin/payments/actions.ts:40-42`.
- Ops: `job_run` (`schema.ts:336-349`), jobs `daily-reconcile`, `daily-backup` (`jobs/schedule.ts:1-4`); `listJobRuns` (`runner.ts:81-83`). Statements page shows last 5 daily runs (`DailyRunPanel`, `admin/statements/page.tsx:55`); settings fetches only the latest backup run (`BackupsPanel`, `admin/settings/page.tsx:82`, failure line `backups-panel.tsx:44-48`, off-server warning `:36-42`), no "last successful" anywhere. `email_log` (`schema.ts:297-320`): FAILED after 5 attempts, otherwise PENDING with `nextAttemptAt`; `emailCounts` all-time (`email/queue.ts:258-264`). Notifications page accepts `?status=` (`admin/notifications/page.tsx:49`), list capped at 50, all-time. Admin dashboard "At a glance" is a link list (`admin/dashboard/page.tsx:107-128`), shown only when `setup.complete || cycle.count > 0`.
- Mobile baseline (D7): tap highlight `globals.css:152` and dock hover gating `:428-433` done in slice 2; inputs 16px; shells `min-h-dvh`; `viewportFit: "cover"` still slice 4.

### Approach

**§6 errors.**
1. `src/components/error-view.tsx` (client): coin + heading + body + actions, M4 copy. Shares the coin/frame markup with `NotFoundView` (move the shared piece into one component both use; no copy-paste). Props: `inShell`, `home` (`HOME.member` | `HOME.admin` | `/`), `digest?`, `onRetry`. Never reads `error.message`.
   Coin: reuse the 404 coin markup unchanged (`not-found-view.tsx:25-39`). Root and global boundaries say "Take me home" (`/`, the 404 label); only member/admin say "Go to dashboard". M4 body becomes "This page didn't load. Try again, or head home." (dropping "Your data is safe": a thrown action may have committed; PRODUCT.md:36).
2. `src/app/error.tsx`, `src/app/(member)/error.tsx`, `src/app/admin/error.tsx`: `"use client"`, narrow `error` with `instanceof Error` for `digest`, call `retry()`. Member/admin pass `inShell` so the dock stays.
3. `src/app/global-error.tsx`: own `<html lang="en"><body>`, `<title>`, `import "./globals.css"` + the Nunito font as in `layout.tsx`, renders `ErrorView` ("Take me home" → `/`); a `useEffect` applies `localStorage["theme"]` to `<html>` with OS fallback (no inline script: CSP nonce unavailable). Verify under `next build && next start` with a forced root-layout throw (S3-3).
4. `onRequestError` in `src/instrumentation.ts` (runtime-agnostic, `console.error` only): `[request-error] <digest> <method> <routePath> <routeType> <message>` + stack. Never logs headers, body or `request.path` (it carries `/s/<token>`, `/invite/<token>`, `?token=`); `routePath` is the pattern. Digest via `typeof err === "object" && "digest" in err`.
5. O5: `runner.ts:72` and `scheduler.ts:31` also log `err.stack` (message stays truncated in the DB).

**E3 PaymentForm.** Wrap the action passed to `useActionState`: `try { return await submit(prev, fd) } catch (e) { unstable_rethrow(e); return { error: <uncertain copy> } }`. `unstable_rethrow` is from `next/navigation`; its browser build rethrows redirect/notFound (`dist/client/components/unstable-rethrow.browser.js:12-19`), needed because a server-action `redirect()` rejects the client call (`server-action-reducer.js:236-255`). Fields stay (component never unmounts). Copy per surface via a new prop (decision S3-1). `NOT_PAYABLE` fires for PAID and CANCELLED too (`submit.ts:39`), so keep its sentence and append "If you just sent a payment, check History." (member) / "If you just sent a payment, reload this page." (`/s`). The success redirect must still navigate on both surfaces: `/payments?sent=1` (e2e `happy-path.spec.ts:175`) and `/s/<token>?sent=1` (add an e2e or manual check).

**§7 mismatch.** `page.tsx:132` passes `expectedMinor`, `submittedMinor`, `currency` to `ReviewActions`. Pure `describeMismatch(expected, submitted, currency)` in `src/lib/payment-mismatch.ts` returns `{ kind: "WAIVED_SHORTFALL" | "ACCEPTED_OVERPAYMENT", differenceMinor, differenceLabel, consequence, confirmLabel }` (M2 copy), used by the page and `verify.ts`. The page's two cards become the Expected / Reported / Difference rows of M2; the "The amounts differ…" warning becomes the consequence box. Note label, `required`, 3–200 kept. Armed label from `confirmLabel`. Matching flow unchanged ("Sure? Mark paid"). Placement: the page renders the Expected/Reported/Difference rows; `ReviewActions` gets `consequence` + `confirmLabel` and renders the box above the note field, linked by `aria-describedby`; the old hint (`review-actions.tsx:40-42`) is removed. Armed button full-width below `sm` with `h-auto whitespace-normal` (long label, `ui/button.tsx:8`). Audit metadata adds `differenceMinor` (absolute) and `kind` (ledger P1, approved with the plan). Server fallback copy at `actions.ts:40-42` reuses the same wording. No settlement change.

**§8 ops.**
1. `lastSuccessfulRun(db, job)` in `runner.ts` (latest `SUCCEEDED` by `finishedAt`).
2. `emailHealth(db, now)` next to `emailCounts`: `{ failedRecent }` (FAILED, `createdAt` ≥ now−7d) and `{ stuck }` (status IN (PENDING, SENDING) AND `nextAttemptAt` < now − 15 min: backoff rows have a future `nextAttemptAt`, so only a dead/blocked scheduler counts; `queue.ts:81-86,114-118`). Failed rule per S3-4.
3. Pure `opsHealth({ billing, backup, email }, now)` → per row `ok | stale | failing | never`. Ignore RUNNING rows. failing = latest finished run (any trigger) FAILED. stale = now ≥ 09:00 Manila and no SUCCEEDED run with `startedAt` ≥ today's Manila start of day (matches `claim()`, `runner.ts:30-33`; a 26h rule false-alarms after an early manual run). never = no SUCCEEDED run ever: neutral icon, "Not run yet", same link. Emails: failed → "Failing · N failed"; stuck only → "Overdue · N waiting too long".
4. `OpsHealthCard` on the admin dashboard below "At a glance" (M5): icon + word + detail + fix link. Billing → `/admin/statements`; backups → `/admin/settings#backups`; emails → `/admin/notifications?status=FAILED` when failed rows exist, else unfiltered `/admin/notifications` (a stuck SENDING row isn't in `?status=PENDING`). Link labels follow the nav: "Emails" (`nav.ts:49`), "Settings", "Statements".
5. Panels: `DailyRunPanel` and `BackupsPanel` gain a "Last successful: <date>" line (O1).
6. Docs (O4): `docs/backup-restore.md:56` stale "sign-in link" → code; retention (`:72`) and off-server guidance (`:41`, `backups-panel.tsx:36-42`) reviewed, no change needed; stale sign-in line is `:57`; `docs/deployment.md` health section names the dashboard card as the job monitor and says `/api/health` stays DB-only by design.

Rejected: a single root `error.tsx` (loses the dock; M4). Rejected: job status in `/api/health` (brief: no sensitive ops info publicly).

### Reuse

`NotFoundView` frame/coin, `buttonVariants({variant:"candy"})`, `HOME` (`nav.ts:57`), `formatMinor` (`lib/money.ts:5-12`), `ConfirmButton` (ReactNode `confirmLabel`), `listJobRuns`/`describeRun`, `emailCounts` neighbour, `STATUS_META` icon+word pattern, `tests/helpers/db.ts` `createTestDb()` with injected `now`.

### Not doing

No partial payments/credits/settlement change; no `/api/health` change; no new job table for the email worker; no age filter on the notifications list (see S3-3); no retention behaviour change; no external monitoring; other forms keep today's behaviour (validation errors already return state; a thrown action unmounts to the boundary); no React component test environment (use `react-dom/server` `renderToStaticMarkup` for the boundary test).

### States

- Error boundary: member shell, admin shell, root (e.g. `/s/<t>`), global-error; phone 390 / desktop 1280; light/dark; with and without digest. Retry re-renders; dashboard link goes to role home.
- Mismatch armed label at 390 with a four-digit amount (wraps, no clip).
- PaymentForm after a thrown submit (member `/pay` and `/s`): fields intact, uncertain copy, button usable; after a real success then re-send: `NOT_PAYABLE` new copy.
- Mismatch: shortfall, overpayment, armed of each, matching (unchanged), missing-note server error; phone/desktop; light/dark.
- Health card: all ok, stale backup (past 09:00, no success today), failed backup run, failed emails, stuck emails, never-run (fresh install); dashboard before setup (S3-2).
- Panels: daily run + backups with "Last successful" and never.

### Decisions

Answered 2026-12-18 via AskUserQuestion: **S3-1 = (a) per surface**; **S3-2 = (a) only after setup**; **S3-3 = (a) globals.css + saved theme**; **S3-4 = (a) failed newer than latest SENT**. M5' placement below "At a glance" (fact: page has a list, not tiles). Plan-critic fixes applied (unstable_rethrow, History/Emails labels, claim()-aligned stale rule, stuck rule, onRequestError never logs `request.path`, M4 copy, ReviewActions placement, armed-label wrap).

- **S3-1 Uncertain-submit copy per surface.** (a) Member `/pay`: "We couldn't confirm your payment was sent. Your details are still here. Check History before sending again." with a link to `/payments` (dock label "History", `nav.ts:36`); `/s`: "…Reload this page to see whether it went through before sending again." (prop on `PaymentForm`). (b) One generic line on both. Recommend (a): a guest on `/s` has no Payments page (`s/[token]/layout.tsx` has no shell), and the brief asks not to encourage duplicates.
- **S3-2 Health card before setup completes.** (a) Show only with "At a glance" (`setup.complete || cycle.count > 0`). (b) Always. Recommend (a): before setup the billing row is "never run" by design, which reads as an alarm during onboarding.
- **S3-3 global-error look and theme.** (a) `import "./globals.css"` + the same `ErrorView`, with an effect applying the saved `localStorage["theme"]` (`theme-toggle.tsx:21`), OS fallback. Supported: Next collects global-error's own styles (`app-render.js:6509-6523`, `error.md:163`). (b) Inline styles + `prefers-color-scheme` only (M4's note). Recommend (a): brief says "Preserve the existing visual identity and theme"; (b) ignores a saved theme. Done when adds: force a root-layout throw under `next build && next start`, styles load.
- **S3-4 When the Emails row clears.** (a) Failing counts FAILED rows newer than the latest SENT row, so it clears once mail flows again (resend queues a new row, `queue.ts:196-209`). (b) Count FAILED in the last 7 days; stays red up to a week after a fix. Recommend (a): matches billing/backup rows, which clear on the next success.
- **M5 placement**: below "At a glance" (the plan said "below the stat tiles"; the page has a list, not tiles).

Build notes (2026-12-18): not-in-plan details kept by the user: absolute dates on the health card, a failed first run shows Failing, "Open History" link, `role="alert"` on error copy, `docs/deployment.md` log-triage line. Email "failed" compares a FAILED row's final attempt (`nextAttemptAt`) with the latest SENT, not `createdAt`.

### Assumptions

- Thresholds: stale per the `claim()`-aligned rule above; email stuck 15 min past `nextAttemptAt`.
- Boundaries call `retry()`, not `reset()`.
- Mobile scope carries D7 (responsive + native feel); nothing new needed here.
- `differenceMinor` stored as an absolute value; `kind` gives the sign.

### Mockups (text sketch, updates M5)

**M5' Admin dashboard — health card** (below "At a glance", same list style)
```
 System health
 ✓ Billing run   OK · last run today 08:01             → Statements
 ⚠ Backups       Stale · last OK 3 days ago            → Settings
 ✕ Emails        Failing · 2 failed                    → Emails
 ⏱ Emails        Overdue · 3 waiting too long          → Emails
 – Backups       Not run yet                           → Settings
```
Each row is one link (`min-h-14`, like "At a glance"); status = icon + word, never colour alone. M2 and M4 above stand.

### Done when

**Automated:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm e2e`.
- New: `tests/ops-health.test.ts` (`opsHealth` all four states; `lastSuccessfulRun`; `emailHealth` failed window + stuck); `tests/payment-mismatch.test.ts` (shortfall/overpayment labels, consequence mentions "fully settled", currency format); `tests/verification.test.ts` audit metadata has `differenceMinor` + `kind`; `tests/error-view.test.ts` renders `ErrorView` with an `Error("secret stack")` and digest → markup has the digest, not "secret"; `onRequestError` test logs digest/path and no headers.
- e2e still passes the matching approve flow and member submit redirect.

**Manual:** the States list; trigger a thrown action in dev (temporary throw) on `/pay` and `/s`.

### Skills

`frontend-a11y` (alert roles, focus, icon+word), `mobile-native`, `make-interfaces-feel-better`, `error-handling`, `security-review` (no leak in boundaries/logs), project `DESIGN.md`/`PRODUCT.md`, `AGENTS.md` (Next docs above).

### You need to do (slice 3)

- [ ] Nothing new to configure: no migration, no env var.

### Baseline

`.shots/before/`: 24 states (390/1280, dark 390 for mismatch), full-page, with geometry JSON. Data: scratch DB `/private/tmp/claude-501/s/457313972432/scratchpad/shoot.db`, script `scratchpad/shoot-script-keep.mjs` (statements `st-verify`/`st-unpaid` for Ana Reyes, payment `pay-shoot` 3000 shortfall / 7000 overpayment on ₱50.00, failing rows `em-fail`, `jr-fail`). Dev on PORT=3400. Full-page shots show the fixed header/dock mid-image (capture artifact).

## Slice 4 — PWA, repo housekeeping, docs, full regression

Status: landed (PR pending)

Branch `feat/pwa-polish` from `main` at `1d63152`. Ask-ledger rows W1–W3, R1–R3, T1 (final pass), X1. Decisions D7, D8, D9 apply. Next 16.4.6 docs read: `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/01-metadata/manifest.md`, `app-icons.md`.

### Ask ledger additions (brief §9–§10, verbatim)

| # | User's words (brief) | Planned change | Status |
|---|---|---|---|
| W1a | "Add a web app manifest." | `src/app/manifest.ts` → `/manifest.webmanifest` | done |
| W1b | "Provide 192×192 and 512×512 icons." | `/app-icon/192`, `/app-icon/512` PNGs | done |
| W1c | "Provide a maskable icon." | `/app-icon/maskable` 512 PNG, mark inside the 80% safe zone, `purpose: "maskable"` | done |
| W1d | "Configure standalone display mode." | Standalone from manifest `display`; `appleWebApp` emits `mobile-web-app-capable`, `apple-mobile-web-app-title`, status-bar-style `default` | done |
| W1e | "Configure application name, description, and theme colors." | name/short_name `ambagan`, `getBrand().description`, `theme_color`/`background_color` `#fff4f2` | done |
| W1f | "Use existing brand assets." | Coin mark (`LOGO_SLICES`) on the pastel ground, same renderer as `apple-icon.tsx` | done |
| W2 | "Do not cache authenticated pages, payment details, statements, or other sensitive information for offline access." / "A full offline-first architecture is outside the scope" | No service worker, nothing cached | done |
| W3 | "Verify the home-screen experience on iOS and Android." | Manifest + icons checked in Chrome devtools (installability); real devices = You need to do | done |
| R1a | "A lightweight, self-hosted shared expense and payment management portal for friends." | `gh repo edit --description` verbatim | done |
| R1b | "Configure the production website URL." | `gh repo edit --homepage https://ambagan.thekovie.com` | done |
| R1c | "Add relevant repository topics: expense-sharing, bill-splitting, self-hosted, nextjs, typescript, sqlite, philippines" | `gh repo edit --add-topic` ×7 | done |
| R2 | "Configure a repository social preview image." | GitHub UI only (no API): You need to do, PNG from `/opengraph-image` | done |
| R3a | "Update the README to distinguish the open-source project from Kovie's privately hosted instance." | New README section after the "Ambagan (Tagalog)" blockquote, before "Why it exists" (wording in Approach 6) | done |
| R3b | "Update authentication and deployment documentation to reflect implemented changes." | Drift fixes + PWA note (Approach 6 list) | done |
| R3c | "Document any new environment variables, configuration options, or database migrations." | `INSTANCE_OWNER` documented (slice 2). `0005` is named nowhere: add it to `docs/deployment.md` Updating. No new env or migration this slice | done |
| R4 | §13 "Document implementation decisions, migrations, and deployment requirements" / §14 deliverables | Slice 4 PR body: summary, affected files, migration/deploy steps (0005: backup first; nothing new this slice), known limitations (C9 previews and W3 devices unverified, in-memory limiter, R2 manual); README `## Known limitations` gains the PWA lines | done |
| T1 | §11 list incl. "PWA manifest and application icons", "Production Docker build and startup", "Database migration compatibility" | Manifest + icon tests; `tests/migration-0005.test.ts`; full `typecheck/lint/test/e2e`; Docker build + run (Done when); each §11 line mapped to a test file, gaps listed in the PR body | done |

### Today

- Icons: `src/app/icon.svg` (favicon), `src/app/apple-icon.tsx:1-22` (180px `ImageResponse`, mark 150/180 on `#fff4f2`). No manifest, no 192/512, no maskable.
- Viewport: `src/app/layout.tsx:24-29` sets `themeColor` light `#fff4f2` / dark `#1e111b`; no `viewportFit`, no `appleWebApp`.
- Safe areas already used but inert without `viewport-fit=cover`: dock `globals.css:381`, shell bottom padding `app-shell.tsx:47`.
- D7 native feel already done: tap highlight `globals.css:152`, dock hover gated `globals.css:428`.
- Proxy matcher `src/proxy.ts:59` excludes `apple-icon`, `opengraph-image`, `icon.svg`; manifest/new icons would currently get the CSP + signed-out redirect pass (not redirected: not in `SIGNED_IN_PREFIXES`, but processed). Test at `tests/metadata.test.ts:32-36`.
- CSP `src/lib/csp.ts:17` `default-src 'self'` covers `manifest-src`.
- Repo: public, description/homepage/topics all empty (`gh repo view`).
- Docs: README already describes codes (`README.md:38,113`) and `INSTANCE_OWNER` (`:145`) but nowhere separates the open-source project from the hosted instance. `docs/database.md:24` has `login_code`; `docs/deployment.md:24` has `INSTANCE_OWNER`.
- Docker: `Dockerfile` multi-stage standalone; healthcheck hits `/api/health`.

### Approach

1. Extract the coin-on-pastel `ImageResponse` from `apple-icon.tsx` into `src/components/brand/coin-icon.tsx` → `coinIcon(size, markRatio)`; `apple-icon.tsx` calls it (output unchanged: 180, ratio 150/180).
2. `src/app/app-icon/[variant]/route.tsx`: `GET` for `192` | `512` (mark ratio 150/180, same as `apple-icon`) | `maskable` (512, mark ratio 0.6 so it sits inside the 80% safe circle). `generateStaticParams` so all three prebuild, plus `dynamicParams = false` so anything else 404s (the default would render unknown params at request time).
3. `src/app/manifest.ts`: `name`/`short_name` "ambagan", `description: getBrand().description`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, `background_color`/`theme_color` `#fff4f2`, `icons` = 192, 512 (`purpose: "any"`), maskable 512 (`purpose: "maskable"`). `export const dynamic = "force-dynamic"` so `INSTANCE_OWNER` is read at request time (the build has no env, `brand.ts:1`).
4. `layout.tsx` viewport gains `viewportFit: "cover"` (activates the existing safe-area insets); metadata gains `appleWebApp: { capable: true, title: "ambagan", statusBarStyle: "default" }`. Side effects of cover: `bill-builder.tsx:351,365` `sticky bottom-24` → `bottom-[calc(6rem+env(safe-area-inset-bottom))]` (else the step nav touches the dock on notched iPhones); landscape: body `padding-inline` safe-area insets (D12).
5. Proxy matcher adds `manifest.webmanifest|app-icon/`; metadata test adds `/manifest.webmanifest`, `/app-icon/192`, `/app-icon/maskable` to "skips".
6. Docs:
   - README section (verbatim): "**This repo and the hosted instance.** This repository is the self-hostable project. Kovie also runs a private, invitation-only instance of it for friends; registration there is closed and it isn't a service others can sign up for." Say "public repository", not "open-source licensed" (no `LICENSE` file).
   - README `## Known limitations`: no offline use; on iOS sign in inside the installed app with the 6-digit code.
   - `docs/deployment.md:14` "use the emailed link" → the code; Updating section: "`0005` adds `login_code` (additive: one table, one index). Take a backup before updating, as for any migration. An older image ignores the table."; PWA note: manifest/icons are served by the app without a session (don't put them behind proxy auth); on iOS the installed app has its own storage, so a magic link opened from Mail signs in Safari, not the app: use the code.
   - `docs/testing.md:25` admin signs in with the emailed code; `docs/backup-restore.md:12` add sign-in codes to what's left out; `docs/billing.md:83` prune also covers sign-in codes.
7. `gh repo edit` (R1, per D9/D11), then full regression + Docker (T1).

Rejected: static PNGs in `public/` (a second copy of the logo that drifts; `logo-png.ts` already shows the regenerate-by-hand cost). Rejected: `icon.tsx` + `generateImageMetadata` (adds three more `<link rel=icon>` tags next to `icon.svg`).

### Reuse

`LOGO_SLICES`/`LOGO_HEX`/`LOGO_STROKE`/`LOGO_VIEWBOX` (`components/brand/logo-mark`), `getBrand()`, `tests/metadata.test.ts` matcher pattern, existing safe-area CSS.

### Not doing

Service worker, offline page, install prompt UI, splash screens (`apple-touch-startup-image`), dark-variant icons, screenshots/shortcuts in the manifest, a LICENSE file, any README rewrite beyond the instance and limitations lines.

### States

- `/manifest.webmanifest`: 200 signed-out, JSON with 3 icons; owner set vs unset changes description only.
- `/app-icon/192|512|maskable`: PNG of the stated size, signed-out 200; `/app-icon/foo` 404.
- Chrome devtools → Application → Manifest: no installability errors; maskable preview shows the whole coin.
- Pages unchanged visually at 390/1280; on notched iPhone the dock clears the home indicator (now that insets apply); bill-builder step nav keeps its gap above the dock.
- Landscape on a notched iPhone: body padded by the side insets; nothing under the notch.
- Installed launch: standalone, opens `/` → role home or `/login`.

### Decisions

- **D7 Mobile scope** (carried): responsive + native feel; remaining item is `viewportFit: "cover"`.
Settled 2026-12-18 (AskUserQuestion).
- **D9 Production URL**: `https://ambagan.thekovie.com`.
- **D11 Repo metadata write**: yes, `gh repo edit` during the build (description verbatim, homepage, 7 topics).
- **D12 Landscape under the notch**: keep `cover`; `globals.css` base `body { padding-inline: env(safe-area-inset-left) env(safe-area-inset-right); }` (zero in portrait).

### Assumptions

- Manifest `theme_color` is the light value; dark mode keeps the `themeColor` media meta (manifest has one colour).
- `statusBarStyle: "default"` (not `black-translucent`), so iOS never draws content under the status bar and the sticky header needs no top inset.
- Manifest `background_color` is light too, so Android's dark-mode splash flashes light briefly.
- No baseline shots: nothing visible changes in a desktop/emulated browser; verify shoots the icons and devtools manifest pane as new states.

### Done when

**Automated**: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm e2e`. New: `tests/manifest.test.ts` (fields, 3 icons with sizes/purpose, description follows `INSTANCE_OWNER`; icon route returns `image/png` with PNG-header width/height per variant, 404 for unknown); matcher skips manifest + `/app-icon/*`; `tests/migration-0005.test.ts` (pattern and `foldersUpTo` from `migration-0002.test.ts`: seed a 0004 DB with user/statement/payment, apply 0005, rows intact, `login_code` + `login_code_email_created_idx` exist).

Docker (also in CI `ci.yml:54-76`; local run is the pre-PR check):
```
docker build -t ambagan:slice4 .
docker run -d --name ambagan-s4 -p 3000:3000 -v ambagan-s4-data:/data -e AUTH_SECRET="$(openssl rand -base64 32)" -e APP_URL=http://localhost:3000 -e ADMIN_EMAIL=ci@example.com -e SMTP_HOST=localhost -e SMTP_FROM_EMAIL=ci@example.com ambagan:slice4
```
Wait ≤ 40s for `healthy`; `/api/health` 200; `/manifest.webmanifest` 200; `curl /login | grep 'rel="manifest"'`. Then `docker stop`, `docker cp ambagan-s4:/data/ambagan.db`, `sqlite3 … "select count(*) from __drizzle_migrations; select name from sqlite_master where name='login_code'"` → 6 and `login_code` (migrations log nothing). Clean up: `docker rm -f ambagan-s4; docker volume rm ambagan-s4-data`.

**Manual**: devtools Manifest pane; maskable preview; one landscape check (`mobile-native`).

### Skills

`mobile-native` (viewport-fit, standalone, safe areas), `frontend-a11y` n/a (no new UI), project `AGENTS.md` (Next docs first).

### You need to do (slice 4)

- [ ] Install to home screen on an iPhone and an Android phone after deploy (W3).
- [ ] Upload the repository social preview image in GitHub → Settings → Social preview, using `<APP_URL>/opengraph-image` saved as PNG (R2).
