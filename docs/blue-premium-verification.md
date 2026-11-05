# Blue Premium Verification upgrade

Date: 2026-11-05

Scope: **Blue Premium Verified badge only**. White/Gold verification, legacy badge behavior, membership prices/benefits, coins, payments, and renewal deduction mechanics were not changed.

## What changed

### Server / database
- Added one new repeatable migration: `supabase/migrations/202611050001_blue_premium_verification.sql`.
- Blue eligibility is now exactly:
  1. active paid **Premium or Gold** subscription;
  2. no recorded rule/flagged-word/moderation violation in the preceding **7 × 24 hours**.
- The conduct window uses the database server clock (`now()`), includes the current partial day, and reads existing evidence:
  `moderation_events`, `public_moderation_attempts`, confirmed `verification_violations`, and `user_bans`.
  Unconfirmed reports, private notes, allowed content, and restored content do not create a new violation.
- Eligibility only unlocks **Request Verification**. Submission creates/reuses a **Pending Approval** application; it never activates a badge.
- Admin review rechecks live membership and conduct, binds approval to the current subscription, writes audit/history timestamps, and reuses the existing notification triggers.
- Self-approval, non-admin approval, forged application/badge/subscription writes, duplicate pending applications, and private-column reads are blocked by RPC authorization, RLS/column grants, and existing guards.
- Blue expiry is subscription-bound. A contiguous already-funded renewal chain can extend an **active** approval; a purchase after a lapse cannot resurrect an expired/suspended approval. After a lapse the user must submit a new eligible application and receive explicit admin approval.
- Sensitive helpers are revoked from clients; self-service RPCs remain authenticated-only; admin/sweep RPCs remain service-role-only.

### Web and native UI
- Rewrote the Blue flow in both `VerificationCenter` components around the two-check contract.
- Added `BlueEligibilityStatus` on both platforms: green ✔️ / red ✖️ for “Active Premium” / “No Active Premium” and “No violations in the last 7 days” / “Recent violation detected”.
- Request button is disabled unless both checks pass; server rechecks on submit and review.
- Admin queue now shows the Blue two-check result plus account/subscription context; internal rejection notes stay private.
- Feed posting now asks the live `user_is_verified` RPC instead of trusting a stale profile boolean.
- Badge caches drop expired positives on a shared clock and invalidate the affected account when membership changes; native badges no longer fall back to a stale cached type.

### Optional expiration reminder
- Added nonblocking web/native reminders mounted beside the existing announcement prompt.
- Shows only inside the final two days of an active paid period, using the actual server expiry, renewal price, and coin balance.
- Hidden when a contiguous renewal is already funded, or when a compatible `auto_renew` flag is true and the actual balance covers the actual price.
- Visible close / “Not now”; dismissal is remembered per account + subscription cycle on the device.
- Yields to existing intro/terms/announcement prompts and links to the existing manage-renewal / get-coins surfaces.
- Theme-aware light/dark styling; no purchase, renewal, coin deduction, or badge activation is performed by the reminder.

## Reused systems
- `verification_applications`, `verification_badges`, `verification_badge_events`, admin verification queue/review RPCs, admin audit logs.
- Existing verification notification triggers and notification write lockdown.
- Existing membership subscriptions/policy/wallet RPCs (`my_membership`, `purchase_membership`, `expire_memberships`) without changing prices or deduction logic.
- Existing moderation records and public moderation recorder.
- Existing web `Modal`, native `Sheet`, membership hooks, prompt coordination, and badge components/caches.

## Important renewal note
This checkout’s membership system is **manual-renewal only**; there is no active automatic coin-deduction engine. The reminder supports an optional `auto_renew` compatibility field for a connected billing provider and defaults it to false. No auto-deduction logic was invented or enabled. The “failed automatic renewal” scenario was tested as the equivalent server outcome: no successful funded next period exists, membership expires, and Blue becomes inactive.

## Migration necessity
A migration was necessary because eligibility, approval, expiry, and badge restoration must be enforced server-side. Client-only checks would be bypassable. No existing migration was edited; the new migration is additive/repeatable and preserves existing records.

## Verification results
- `npm run test:membership`: **52 passing** total
  - disposable PostgreSQL suites: **38 passing** (20 existing membership + 18 Blue lifecycle/authorization)
  - Blue shared contract/reminder/cache tests: **7 passing**
  - membership parity tests: **7 passing**
- Blue PostgreSQL coverage includes free/Premium/Gold eligibility, real flagged-word/moderation records, rolling 168-hour boundary, concurrent/idempotent submission, admin approve/reject, privacy/RLS, self/unauthorized approval, purchase never granting a badge, expiry, post-gap manual renewal, new application/reapproval, uninterrupted funded renewal, failed-renewal outcome, White/Gold/legacy preservation, and repeat migration safety.
- Related guards: verification/moderation, Task H expiry/verification, native verification/profile, migration dollar-quoting, migration check constraints, notification trigger, notifications-never-block-writes — **passing**.
- Native suite: **1261 passing**.
- Web `tsc --noEmit`: **pass**.
- Native `tsc --noEmit`: **pass**.
- Web production `next build`: **pass**.
- ESLint: unchanged pre-existing baseline (**35 errors / 75 warnings**); changed-file lint has **0 errors** (2 pre-existing admin `<img>` warnings).
- No live Supabase project was inspected or deployed; database tests ran against disposable embedded PostgreSQL.
