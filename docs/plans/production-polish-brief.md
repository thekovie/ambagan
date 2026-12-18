# Ambagan — Production Polish & Reliability Update (original brief, verbatim)

Pasted from the `/workflow:kickoff` request on 2026-12-18. The plan is `production-polish.md`; this file is the source its ask ledger quotes.

## 1. Objective

Improve Ambagan's existing functionality, reliability, authentication experience, and public-facing identity through targeted, high-impact changes.

This is not a major redesign or expansion into a public bill-splitting platform. Preserve the existing design language, architecture, billing logic, and core features wherever possible.

Repository: https://github.com/thekovie/ambagan

## 2. Branding and Platform Identity

Priority: High

Some visitors mistakenly assume they can register and create their own expense-sharing groups. Clarify that the hosted instance is privately managed by Kovie for shared expenses among friends.

### Updated Branding

- Display name: ambagan
- Tagline: Split it, settle it.
- Site title: Ambagan — Kovie's Shared Expense & Payment Tracker
- Positioning: Private shared expense and payment management

### Sign-in Page Description

> A little space for Kovie and friends to split bills, share expenses, and settle payments.

### Disclaimer

> This instance of ambagan is privately managed by Kovie for his friends and invited members. Public registration and the creation of independent groups are not available.

### Requirements

- Apply consistent messaging across the sign-in page, invitation pages, metadata, social previews, and relevant email templates.
- Keep the disclaimer subtle but sufficiently visible.
- Do not imply that the open-source project itself cannot be independently self-hosted.
- Make deployment-specific branding configurable rather than permanently hardcoding Kovie's identity.
- Preserve the existing logo, tagline, and visual identity.

## 3. Website Metadata and Social Previews

Priority: High

Improve the existing metadata implementation.

### Meta Description

> A private, invitation-only platform managed by Kovie for splitting group expenses, tracking shared subscriptions, and settling payments among friends.

### Requirements

- Centralize shared metadata constants.
- Improve page-specific titles and descriptions.
- Complete Open Graph and Twitter/X metadata.
- Improve the existing branded 1200×630 social preview image.
- Ensure absolute metadata URLs resolve correctly to the production domain.
- Correct nested metadata overrides that unintentionally discard inherited properties.
- Verify link previews on Messenger, Discord, Telegram, and iMessage.
- Ensure metadata assets remain publicly accessible without authentication.
- Exclude metadata assets from unnecessary proxy processing where appropriate.
- Preserve existing search engine indexing restrictions.
- Never expose personal or financial information in private-link previews.

No public-facing marketing website, SEO landing page, or public sitemap is required.

## 4. Email OTP Authentication

Priority: High

Introduce a six-digit email verification code as the primary authentication method, replacing the current dependency on clickable magic links.

The objective is to improve authentication on mobile devices and in-app browsers, where opening an emailed magic link may result in a different browser session.

### Proposed Authentication Flow

1. User enters their invited email address.
2. Ambagan sends a six-digit verification code.
3. User enters or pastes the code without leaving the browser.
4. The server validates the verification code.
5. A secure authenticated session is established.
6. User is redirected to their intended destination or role-based dashboard.

### Authentication Requirements

- Generate cryptographically secure six-digit numeric codes.
- Set a 10-minute expiration period.
- Allow a maximum of five verification attempts per code.
- Provide a 60-second resend cooldown.
- Implement server-side rate limiting by email and IP address.
- Use secure, keyed verification storage rather than plaintext codes.
- Invalidate codes after successful verification.
- Invalidate previous codes when a new code is issued.
- Protect against account enumeration, replay attacks, brute-force attempts, and concurrent verification attempts.
- Ensure resend requests cannot circumvent overall verification attempt limits.
- Maintain existing account activation and invitation requirements.
- Preserve existing admin and member permissions.
- Never expose verification codes in application logs or administrative email logs.

### User Experience Requirements

- Support mobile OTP autofill using `autocomplete="one-time-code"`.
- Support pasting the entire verification code.
- Support leading zeroes in verification codes.
- Automatically focus the verification input.
- Display a resend countdown.
- Provide clear feedback for incorrect or expired codes.
- Allow users to change their email address.
- Provide loading and submission states.
- Prevent accidental duplicate submissions.
- Ensure accessibility and keyboard navigation.
- Maintain compatibility with mobile and in-app browsers.
- Design a branded OTP email using existing email templates and branding.

### Compatibility and Architecture

- Investigate the safest implementation within the existing Auth.js authentication architecture.
- Do not unnecessarily replace the authentication library or create a parallel session system.
- Existing magic links may remain available as a fallback during the migration.
- Preserve existing user accounts and sessions where technically feasible.
- Review how invitation acceptance integrates with the new authentication flow.
- Do not introduce passwords or additional authentication providers.

## 5. Preserve Destinations After Authentication

Priority: High

Currently, users accessing a protected page while signed out are redirected to their dashboard after authentication, losing their original destination.

For example, a member clicking a payment reminder should be taken directly to the relevant statement after signing in.

### Requirements

- Preserve the original internal destination throughout authentication.
- Support destinations from statement notifications, payment reminders, and admin notifications.
- Validate redirect destinations server-side.
- Prevent open-redirect vulnerabilities.
- Enforce existing authorization and statement ownership checks.
- Default to the appropriate role-based dashboard when no valid destination exists.
- Handle expired sessions consistently.
- Maintain the existing role-based landing behavior for ordinary sign-in requests.

## 6. Application Error Handling

Priority: High

Introduce branded application error boundaries to complement the existing loading states and custom 404 pages.

### Requirements

- Add appropriate `error.tsx` and `global-error.tsx` implementations.
- Provide retry and return-to-dashboard actions.
- Display understandable error messages.
- Avoid exposing internal implementation details or stack traces.
- Log unexpected failures server-side.
- Handle uncertain payment submission outcomes without encouraging duplicate submissions.
- Preserve form data where reasonably possible after recoverable errors.
- Preserve the existing visual identity and theme.

## 7. Payment Confirmation Improvements

Priority: Medium

Improve clarity when an administrator approves a payment whose amount differs from the outstanding balance.

### Requirements

- Display the expected amount.
- Display the reported payment amount.
- Display the difference.
- Explicitly explain whether approving the payment will waive an outstanding amount or accept an overpayment.
- Clearly state that approval will mark the statement as fully settled.
- Retain the mandatory adjustment reason.
- Require deliberate confirmation.
- Preserve the adjustment reason in the existing audit history.

Do not introduce partial payments, payment credits, or modify existing settlement calculations as part of this update.

## 8. Operational Reliability

Priority: Medium

Improve visibility into existing background processes without overengineering the infrastructure.

### Requirements

- Display the last successful scheduled billing run.
- Display the last successful backup.
- Highlight failed or overdue email deliveries.
- Make existing administrative health indicators more actionable.
- Ensure operational failures are logged appropriately.
- Review backup retention and off-server backup guidance.
- Review health monitoring for background job failures.
- Do not expose sensitive operational information through public health endpoints.

Retain the existing single-container architecture, SQLite database, and built-in scheduler.

## 9. Lightweight PWA Support

Priority: Low

Improve Ambagan's mobile home-screen experience.

### Requirements

- Add a web app manifest.
- Provide 192×192 and 512×512 icons.
- Provide a maskable icon.
- Configure standalone display mode.
- Configure application name, description, and theme colors.
- Use existing brand assets.
- Verify the home-screen experience on iOS and Android.

Do not cache authenticated pages, payment details, statements, or other sensitive information for offline access.

A full offline-first architecture is outside the scope of this update.

## 10. Repository Housekeeping

Priority: Low

Update the GitHub repository's public presentation.

### Suggested Repository Description

> A lightweight, self-hosted shared expense and payment management portal for friends.

### Requirements

- Configure the production website URL.
- Add relevant repository topics:
  - expense-sharing
  - bill-splitting
  - self-hosted
  - nextjs
  - typescript
  - sqlite
  - philippines
- Configure a repository social preview image.
- Update the README to distinguish the open-source project from Kovie's privately hosted instance.
- Update authentication and deployment documentation to reflect implemented changes.
- Document any new environment variables, configuration options, or database migrations.

## 11. Testing and Acceptance Criteria

Ensure regression coverage for the following:

- [ ] OTP generation, expiration, verification, and invalidation.
- [ ] OTP resend and rate-limiting behavior.
- [ ] OTP brute-force and replay protection.
- [ ] Unauthorized and deactivated account access.
- [ ] Existing member invitation flow.
- [ ] Session creation and persistence.
- [ ] Destination preservation after authentication.
- [ ] Open-redirect prevention.
- [ ] Role-based access and statement ownership.
- [ ] Metadata rendering and social preview assets.
- [ ] Private-link information protection.
- [ ] Application error recovery.
- [ ] Payment verification and mismatched amount confirmation.
- [ ] Existing billing, notification, and backup processes.
- [ ] PWA manifest and application icons.
- [ ] Mobile responsiveness and accessibility.
- [ ] Light and dark theme compatibility.
- [ ] Production Docker build and startup.
- [ ] Database migration compatibility.

All existing tests must continue passing, except where intentionally updated to reflect the new authentication flow.

## 12. Implementation Order

### Phase 1 — Authentication

- Investigate the existing Auth.js implementation.
- Implement email OTP authentication.
- Update invitation and sign-in flows.
- Implement secure OTP verification and rate limiting.
- Preserve authentication destinations.
- Add authentication regression tests.

### Phase 2 — Identity and Metadata

- Implement private-instance branding and disclaimer.
- Improve website metadata.
- Improve social preview images.
- Fix route-specific metadata inheritance.
- Validate production metadata and social previews.

### Phase 3 — Reliability

- Implement branded error boundaries.
- Improve payment confirmation wording.
- Improve operational status indicators.
- Verify existing billing and notification processes.

### Phase 4 — Final Polish

- Add lightweight PWA support.
- Complete repository housekeeping.
- Update documentation.
- Perform full regression testing.
- Verify the production build.

## 13. Development Constraints

- Investigate the existing implementation before modifying it.
- Cross-reference this brief with the current repository to avoid duplicating existing functionality.
- Prefer small, targeted, maintainable changes.
- Do not redesign the application.
- Do not introduce public registration, independent groups, or multi-tenancy.
- Avoid unnecessary dependencies and infrastructure.
- Preserve all existing user data and financial records.
- Maintain the existing database architecture.
- Maintain mobile-first design and both light and dark themes.
- Maintain existing privacy and security commitments.
- Do not introduce unrelated refactoring or scope creep.
- Document implementation decisions, migrations, and deployment requirements.
- Work on a dedicated development branch and submit changes through a pull request.
- Do not merge directly into the production branch without approval.

## 14. Expected Deliverables

- Working implementation of the agreed improvements.
- Updated automated tests and regression coverage.
- Updated project documentation.
- Summary of changes and affected files.
- Deployment and migration instructions, if required.
- Disclosure of known limitations and unresolved issues.

The final result should feel like a more polished, reliable version of the existing Ambagan application, not a different product.
