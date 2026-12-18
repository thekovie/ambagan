# Production polish & reliability update

Brief (verbatim): `docs/plans/production-polish-brief.md`. Profile: lean. Branch: `feat/production-polish` (base and production branch are both `main`).

The work runs as four slices, one per session, in the brief's phase order. Decisions for all four are settled up front so later sessions don't re-open them.

| Slice | Scope | Status |
|---|---|---|
| 1 | §4 Email OTP, §5 destination preservation | Status: landed (PR #68) |
| 2 | §2 Branding, §3 metadata and social previews | Status: landed (PR pending) |
| 3 | §6 error boundaries, §7 payment mismatch confirmation, §8 ops indicators | Status: planned |
| 4 | §9 PWA, §10 repo housekeeping, docs, full regression and Docker build | Status: planned |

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
| E1 | "`error.tsx` and `global-error.tsx`" with retry and dashboard actions, no stack traces | Root `error.tsx` + `global-error.tsx`, plus `(member)` and `admin` segment boundaries keeping the shell (M4); show `digest` only | 3 | planned |
| E2 | "Log unexpected failures server-side" | `onRequestError` in `src/instrumentation.ts` | 3 | planned |
| E3 | "uncertain payment submission outcomes without encouraging duplicate submissions" / "Preserve form data" | `PaymentForm` catches a thrown action, keeps fields, says "check Payments before sending again"; `NOT_PAYABLE` copy says it may already be in | 3 | planned |
| P1 | Expected, reported, difference; waive vs overpayment; "fully settled"; reason; deliberate confirm; audit | Summary block in `ReviewActions` (M2), consequence in the armed label, audit adds `differenceMinor` + `kind` | 3 | planned |
| O1 | "last successful scheduled billing run" / "last successful backup" | `lastSuccessfulRun(db, job)`; shown on a dashboard health card and in the two panels | 3 | planned |
| O2 | "Highlight failed or overdue email deliveries" | Failed (7 days) + stuck (PENDING > 15 min past `nextAttemptAt`) counts, linked to the filtered notifications page | 3 | planned |
| O3 | "Make existing administrative health indicators more actionable" | Each health row links to its fix page (M5) | 3 | planned |
| O4 | "Review backup retention and off-server backup guidance" / "Review health monitoring" / public health endpoint | Docs review; `/api/health` stays `{status, database}` | 3/4 | planned |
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

- [ ] Approve and merge the Next.js security-upgrade PR (D10) before slice 1.
- [ ] After slice 1 deploys: migration `0005` runs automatically on start (`src/server/db/client.ts`); take a backup first.
- [ ] Set `INSTANCE_OWNER=Kovie` in production env (slice 2).
- [ ] Check link previews on Messenger, Discord, Telegram, iMessage after slice 2 deploys.
- [ ] Install to home screen on an iPhone and an Android phone after slice 4 deploys.
- [ ] Upload the repository social preview image in GitHub → Settings (slice 4).

## Baseline

`.shots/before/` (captured at kickoff, before any edit).

## Slice 2 — Branding, metadata and social previews

Status: landed (PR pending)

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
- [ ] Decide on PR #67 (Next 16.4.2 → 16.4.6 security fix); build and dev keep printing the vulnerability notice.

Follow-ups: `.shots/follow-ups.md`. Follow-up 1 done: OG alt now comes from `generateImageMetadata` (owner included), so the image URL is `/opengraph-image/og`.

### Baseline

`.shots/before/` (2026-12-18): login email/code (390, 1280, dark), invite valid/invalid, share, `og-image.png`, `metadata.txt`. Tokens via admin UI with dev console codes; scripts in the session scratchpad.
