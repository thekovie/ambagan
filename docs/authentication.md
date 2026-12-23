# Authentication

Invitation-only, passwordless. Members sign in with a 6-digit emailed code (the same email carries a one-time link as a fallback); there is no self-signup.

## Stack

- Auth.js v5 (`next-auth@beta`) with the Drizzle adapter and the Nodemailer provider.
- **Database sessions** (30 days, refreshed daily). Sessions live in the `session` table, so deleting a member's rows or deactivating them takes effect on the next request.
- Config is lazy (`NextAuth(() => buildConfig())` in `src/server/auth/config.ts`): env and database are read per request, never at build time.

## Flow

1. **Admin invites a member** (Admin → Members): a `user` row (`MEMBER`) is created and `createInvitation()` issues a 256-bit token. Only its SHA-256 is stored (`invitation.token_hash`). Links expire after 7 days; a new invitation revokes older pending ones for that member.
2. The member opens `/invite/<token>`. A valid link shows a confirm button; `acceptInvite` marks the invitation used (single use, conditional update), requests a sign-in code for the member's address and shows the code step for that fixed address.
3. **Request a code** (`/login`, or the invite page): `requestLoginCode` validates the email with Zod and the optional `next` with `safeNext`, applies the per-IP limit, and calls Auth.js `signIn("nodemailer", { redirect: false })`. Inside `sendVerificationRequest`, `issueLoginCode` (one write transaction) enforces the 60-second resend cooldown, marks the address's open codes invalidated and stores a new row (HMAC-SHA256 of `email:code`, key derived from `AUTH_SECRET` with HKDF, as for share links; 10-minute expiry). Mail goes out only if `checkSignIn` passes, but a row is stored for every valid address, so the reply, the countdown and the attempt limits are identical for members and strangers. The email carries the code and, as a fallback, the Auth.js link (works once, 30 minutes).
4. **Enter the code** (`verifyLoginCode` in `login/actions.ts`): per-IP limit (30 per 15 minutes), then one write transaction: refuse if the address has 10 failed tries across all its codes in the last 15 minutes (resending cannot reset this), count the try *before* comparing (max 5 per code), compare the HMAC in constant time, and mark the code consumed with a conditional update (single use, safe under concurrent requests). Every refusal reads "That code didn't work or has expired".
5. **Hand-off to Auth.js**: on success `mintHandoffToken` stores a 256-bit, one-minute token in `verificationToken` in the exact shape Auth.js stores its own links (sha256 of token + `AUTH_SECRET`, which `buildConfig` sets explicitly), and the action returns the callback URL. The browser opens it with `window.location.assign` (never a server-action `redirect()`: Next would fetch the callback itself and the session cookie would be lost). The unmodified Auth.js callback re-runs the `signIn` check, sets `emailVerified`, creates the database session and redirects to `callbackUrl`. `tests/sign-in-flow.test.ts` runs the real callback to pin this.
6. **Destination**: `/login?next=/statements/<id>` (set by the proxy, or by `requireUser`/`requireAdmin` for a stale cookie via the `x-next-path` header the proxy sets) is carried through both steps as a hidden field and passed as the Auth.js `callbackUrl`. `safeNext` accepts only a path inside a signed-in area (no `//`, backslash, scheme, dot segments, encoded slash or dot, control characters, more than 512 characters), and the Auth.js `redirect` callback (`authRedirect`) allows only same-origin paths that pass it, or exactly `/login` for sign-out. Anything else lands on `/`, which sends admins to `/admin/dashboard` and members to `/dashboard`. The destination page still runs its own authorization (`requireUser`, statement ownership).

## Who may sign in (`checkSignIn`)

- Email must belong to an existing, active `user`.
- Exception: `ADMIN_EMAIL` bootstraps (or promotes) the first administrator on its first request.
- Unknown and deactivated addresses get the same "check your email" page as valid ones, but no email is sent. This avoids revealing who is in the group.
- The Auth.js `signIn` callback re-checks at the moment the code or link is used, so a member deactivated after the code was sent cannot use it.

## Authorization

- `requireUser()` / `requireAdmin()` (`src/server/auth/session.ts`) run in the `(member)` and `admin` layouts and in every page. Server actions must call them again (layouts do not protect actions).
- `canAccess(user, role)` is the single rule: deactivated users have no access; admins can do everything members can.
- Signed-in non-admins get a **404** on `/admin/*`.
- `src/proxy.ts` redirects requests with no session cookie to `/login?next=<path>`. It is a UX shortcut only: it cannot validate a session, so it is never the security boundary.

## Abuse protection

- **Pinned origin:** `AUTH_URL` is set from `APP_URL` on every request, so emailed links (and Auth.js redirects) always use our own origin and a forged `Host`/`X-Forwarded-Host` cannot redirect a sign-in token to an attacker's site.
- **Only server actions can request links.** `POST /api/auth/*` returns 404; the route serves only `GET` (magic-link callback, csrf, session). This keeps the limiters below on every entry path.
- Per address the limits live in the database (`login_code`): a 60-second resend cooldown (never shown as an error, so nobody can use it to lock someone else out), 5 tries per code and 10 failed tries per 15 minutes across codes. Fixed-window in-memory limiter (`src/server/auth/rate-limit.ts`) per client: 20 code requests and 30 code checks per 15 minutes (an IPv6 client is its whole /64 block), bounded to 2000 tracked keys (oldest evicted in O(1)). Single process only; move to SQLite if the app ever runs more than one instance.
- **Client IP** (`client-ip.ts`) is the *last* `X-Forwarded-For` entry, i.e. the hop appended by our single trusted proxy. Earlier entries and `X-Real-IP` are client-controlled and ignored. The reverse proxy must append to (not blindly pass through) `X-Forwarded-For`; Caddy, Traefik, nginx and Coolify's proxy do.
- **Constant-latency sign-in:** the login email is sent without awaiting SMTP, so response time doesn't reveal whether an address exists. Sign-in mail is sent directly, never queued or retried (the link is a secret that is not stored): a failure is logged on the Emails page and the person simply requests a new link.
- A deactivated member with a live cookie is treated as signed out (no redirect loop).
- Cookies are Auth.js defaults: httpOnly, SameSite=Lax, `Secure` over https. CSRF is handled by Auth.js on its routes and by Next.js origin checks on server actions.
- Responses carry `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy` and `Permissions-Policy`. Every page also gets a Content-Security-Policy with a per-request nonce, and `Strict-Transport-Security` (see [deployment.md](deployment.md#security-headers)).
- Modules that touch secrets or the environment (`env`, the mail transport and worker, the backup and job runners) import `server-only`, so an accidental client import fails the build; the rest of `src/server` is kept out of client code by convention, and no `"use client"` file imports it (checked in review).

## Private share links (friends without an account)

An ambag bill gives every person their own statement, and every statement has a private link, `/s/<token>`, that works with no account and no password. It shows that person's share and how it was worked out, the active payment accounts (with QR), and a form to report their payment. Nothing is marked paid until an admin approves it, exactly as for members.

- **The token** is `statementId.version.signature`, where the signature is HMAC-SHA256 of `share:v1:<id>:<version>` keyed with `AUTH_SECRET`. It is derived, not stored, so the admin can copy a link again at any time. Replacing a link (`rotateShareLink`) bumps `statement.link_version`, so the old URL stops working at once. **Rotating `AUTH_SECRET` invalidates every link** (and every session), so send fresh links afterwards.
- **What a link can do:** view and report on exactly one statement that belongs to a bill, for as long as money is owed or waiting to be checked; once paid or cancelled it is read-only, and ends 90 days after the later of the due date and the settlement. It sets no cookie and reaches nothing else (no dashboard, no other statements, no other people's shares; the bill's full split never leaves the server, only that person's own lines).
- **Checking:** `verifyShareToken` checks the format, compares the signature in constant time *before* touching the database, then requires a bill statement, a matching version, an unexpired link and an active person. Every failure looks the same (a plain 404), so nothing reveals why a link failed. `requireShareAccess` is the first call in every page, action and route under `/s` and `/api/s`; `tests/authz-guard.test.ts` fails if one starts with anything else.
- **Abuse:** the signature is checked first (a pure HMAC), and a valid link is **never** counted or limited: many friends can share one address (mobile data, an office), so limiting valid links could only lock real people out. Only bad links count against the caller's address (30 per 15 minutes, in memory); an address that keeps sending them is turned away, which just keeps junk traffic cheap. The responses carry `Referrer-Policy: same-origin` (the link never reaches another site, yet a form post without JavaScript still carries a real `Origin`), `X-Robots-Tag: noindex` and `Cache-Control: no-store`, and the pages set noindex metadata, so a link does not leak to other sites, search engines or caches.
- **Never stored in the queue:** emails to guests carry only a flag; the link is made when the email is sent, from the statement's current version. So the database and backups never hold working links, and replacing a link also fixes anything still queued or resent.
- **Signing key:** derived from `AUTH_SECRET` with HKDF for this one purpose (`ambagan/share-link/v1`), so the secret itself is never used to sign links.
- **At the reverse proxy:** cap request bodies for `/s/*` (about 64 KB is plenty; the app's general 2 MB limit exists for QR uploads), and keep `/s/` and `/api/s/` paths out of access logs, because the link is in the URL. Chat apps that preview links will fetch them too, which is unavoidable.
- **Guests** are people with no account: a `user` row with `is_guest` set and, when no real address is known, a placeholder `guest-<id>@guests.invalid` (nobody to email, so notifications are skipped). A guest cannot sign in even with a real address (`checkSignIn` refuses guests, answering exactly as for an unknown email) until an admin invites them to join. Guests with a real address get notification emails that link to their private page instead of the signed-in pages.
- **If a link leaks** (sent to the wrong chat): replace it; the old one dies immediately. A leaked link can at worst file a payment report on that one statement, which the admin would decline when the money isn't in the account.

## Email delivery

`sendMail()` (`src/server/email/transport.ts`) uses Nodemailer over SMTP with `requireTLS` unless implicit TLS is configured. In development without SMTP settings the message (including the link) is printed to the server console; with `NODE_ENV=production` it throws instead, and config validation refuses to start without SMTP settings (`src/env.ts`). Login and invitation emails use inline-styled HTML plus a plain-text twin (`auth-templates.ts`); they are sent directly rather than through the notification queue because the one-time link is a secret that must not be stored (see [email.md](email.md)); every other notification uses the hand-built layout in `email-frame.ts` and the queue.

## Environment

`AUTH_SECRET` (32+ chars), `APP_URL`, `ADMIN_EMAIL`, plus the SMTP variables. See `.env.example`.

## Tests

- `tests/auth-domain.test.ts`: tokens, no-self-signup gate, admin bootstrap/promotion, deactivated users, invitation lifecycle (hash-only storage, expiry, single use, revocation), rate limiter, role rule.
- `tests/auth-email.test.ts`: code and link content, HTML escaping. `tests/login-code.test.ts`: generation, hashing, expiry, caps, replay, cooldown, concurrency. `tests/safe-next.test.ts`: open-redirect vectors. `tests/sign-in-flow.test.ts`: the real Auth.js callback. `tests/login-path.test.ts`: stale session keeps its destination.
- Manually verified against a running dev server with a scratch database (see PROJECT_LOG.md): admin bootstrap, unknown address, member vs admin routes, deactivation of a live session, link reuse, invite acceptance.

## Known limitations

- Per-client limits reset on restart. The code limits are per address, so someone who keeps guessing a member's address can block that member's *codes* for 15 minutes (the emailed link still works). A sign-in, sign-out, sign-in within 60 seconds sends no new code (the countdown shows it). The dev-mode console mail print includes the code (development only; production requires SMTP).
- The sign-in link is redeemed by a plain GET, so an email security scanner that prefetches links can use it up; request a new one. (The invite flow already uses a confirm button.)
- `ADMIN_EMAIL` is promoted to admin on every sign-in; changing the variable does not demote the previous admin.
- An invitation is consumed when accepted, before the email is sent; if SMTP is down the member falls back to `/login`.
- Auth.js v5 is still published as a beta.
- No account-level "log out everywhere" button yet (deactivation does it).
