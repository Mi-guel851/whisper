# Whisper membership rollout (Free / Premium / Gold)

This document is the operational companion to migrations
`202611020001_membership_entitlements.sql`,
`202611020002_membership_feature_gates.sql`,
`202611020003_membership_verification.sql`, and
`202611020004_membership_admin.sql`.

**Status:** implemented and tested against a disposable embedded PostgreSQL 18
cluster (`tests/membership-postgres.test.mjs`). No production Supabase project has
been inspected or migrated by this change. Apply to staging first.

## Official tiers

| Benefit | Free | Premium | Gold |
| --- | ---: | ---: | ---: |
| Monthly price (coins, manual only) | 0 | 800 | 2,000 |
| Coins granted per cycle | 0 | 800 | 2,000 |
| New private-chat unlocks / cycle | 5 | 50 | 150 |
| Included hints / cycle | 0 | 30 | 90 |
| Hint after allowance | 4 coins | 4 coins | 4 coins |
| Chat photos | 10 coins each | included | included |
| Feed photos / post | 1 | 4 | 10 |
| Voice / video calls | no (unless legacy earned streak) | included | included |
| Verification eligibility | none | Blue | White (and Blue) |

Gold **replaces** lower allowances; it never stacks them. Text, voice notes,
stickers and anonymous messaging remain free. Existing friends, feed posts,
messages, coin balances and permanent chat unlocks are preserved.

The canonical policy lives in `shared/membership-policy.json` and is seeded into
`public.membership_config` by migration 001. Both apps read the same shared
helpers in `shared/membership.ts` and `shared/member-verification.ts`.

## Lifecycle rules

- **Manual renewals only.** `purchase_membership` never schedules an automatic
  coin deduction. A same-tier purchase while active creates one scheduled
  renewal; a second scheduled renewal is refused (`renewal_already_scheduled`).
- **No rollover.** Usage rows are per subscription (`membership_usage`) or per
  Free calendar month (`membership_free_cycles`). A new cycle starts at zero.
- **Premium → Gold** charges the full 2,000 coins and starts a fresh Gold period
  immediately. There is no proration, refund or credit. The old Premium row is
  marked `replaced` in history. Gold → Premium is refused while Gold is active.
- **Expiry** returns the effective tier to Free. Posts, messages, friendships and
  `chat_unlocks` receipts are never deleted. A scheduled renewal is promoted
  lazily by `membership_active_subscription` / `purchase_membership` and by the
  `expire_memberships` sweep.
- **Permanent chat unlocks.** `chat_unlocks(user_id, conversation_id)` is unique
  and never removed by expiry. The BEFORE INSERT trigger on `direct_messages`
  grants an unlock from the monthly allowance (or refuses with `WH200`
  `monthly_chat_limit`). The legacy `unlock_chat_with_coins` path still works for
  a one-time 40-coin permanent unlock after the allowance is exhausted.

## Server-authoritative RPC surface

Clients call these; they never write tier/usage/badge rows directly:

- `my_membership()`, `purchase_membership(p_tier, p_request_key)`
- `unlock_private_chat`, `unlock_chat_with_coins` (legacy paid fallback)
- `send_chat_photo(p_conversation_id, p_asset_url, p_client_id, …)` — atomic
  authorization + payment + message, idempotent by client id / asset URL
- `whisper_hint_availability(p_message_ids)` → `(message_id, can_unlock,
  unlocked, cost)`; `unlock_hint_with_coins(target_message_id)`
- `membership_feed_photo_limit(p_user)` and the feed gallery triggers
- `conversation_call_eligibility`, `start_call_log`, `end_call_log`
- `apply_member_verification(p_badge, p_request_key)`,
  `my_member_verification()`, `verification_activity_days(p_user)`
- Service-only: `expire_memberships()`, `expire_verifications()`
- Admin-only (service role + `membership_admin_guard`):
  `admin_membership_overview`, `admin_member_verification_queue`,
  `admin_review_verification`, `admin_set_badge_suspension`,
  `admin_record_verification_violation`, `admin_review_activity_day`

All wallet mutations lock `public.coins` first, then account/usage rows, and use
`balance >= price` guards. Natural receipts (`request_key`, `client_id`,
`(user_id, message_id)`, `(user_id, asset_url)`) make retries idempotent.

## Verification

Payment **never** grants a badge.

- **Blue:** active Premium or Gold, ≥ 7 qualified UTC activity days, no prior
  bans, no confirmed guideline/hate-speech violations, admin integrity review.
- **White:** active Gold, ≥ 30 qualified activity days, the same baseline plus an
  enhanced integrity review and a separate approval. Blue approval does not
  imply White approval.
- Activity is recorded server-side only (`membership_activity_days`) from
  genuine direct messages, meaningful public posts and accepted friendships.
  Launches, refreshes, impressions, automation and unsubstantiated reports do not
  count. Admins can mark a day qualified/unqualified with an audited reason.
- Applications are free and idempotent by `(user_id, request_key)`. Approval
  re-checks eligibility and requires `p_integrity` (and `p_enhanced` for White);
  otherwise the RPC returns `integrity_review_required`.
- Badge expiry/suspension is handled by `expire_memberships` /
  `expire_verifications` and synced to `profiles.is_verified` /
  `verification_expires_at`. A profile-edit trigger blocks clients from minting
  or extending badges.

### Legacy verification policy

- Existing `profiles.is_verified` rows are backfilled into `verification_badges`
  as `legacy_blue`, preserving the original expiry. A legacy row with a NULL
  expiry is preserved as `infinity` (documented configurable default) rather than
  silently revoked; review these accounts before tightening.
- Legacy paid pending applications remain reviewable (`is_legacy = true`) and
  require an explicit `p_legacy_ack` from the admin. No refund is issued by the
  migration.
- `purchase_verification_application` now returns `verification_now_free` and
  never debits. `set_verification_auto_renew` forces `false`; all existing
  `verification_auto_renew` flags are reset to `false`.
- Legacy earned call unlocks (`conversation_call_unlocks`) still admit calls for
  Free accounts. Legacy verified accounts keep a feed-photo floor of 4 via
  `membership_feed_photo_limit` (it does not stack above the plan limit).

## Admin

`app/admin/memberships` and `app/admin/verifications` use the existing
`requireAdmin` boundary (JWT + allowlist + `ADMIN_GRANT_PIN`) and service-role
RPCs. Every mutation writes `admin_audit_logs` with `membership.*` actions.
The queue exposes badge status/suspension reason; approve/reject/suspend/restore
and activity/violation reviews are audited. Raw reports are not confirmed
violations.

## Expiry maintenance

- `GET /api/verification/expire` (cron, `CRON_SECRET`) calls
  `expire_memberships()`, which expires memberships and typed badges and promotes
  scheduled renewals. It performs **no** automatic deductions.
- `lib/serverVerificationSweep.ts` also triggers a throttled (5-minute) sweep on
  traffic so expiry does not depend solely on cron.
- Effective tier/badge reads are time-aware even before a sweep runs.

Schedule the cron in the deployment platform (e.g. Vercel Cron every 5–15 min).
No cron schedule is committed here because the hosting target was not specified.

## Upload / anti-abuse limits

- DB rate windows (`membership_rate_windows`): 1,000 direct messages/day,
  60 chat photos/hour, 60 hint unlocks/minute, plus application throttles.
- Feed gallery counts are enforced by BEFORE INSERT/UPDATE triggers, not only by
  the composer.
- Cloudinary: `app/api/cloudinary/sign` pins folder/owner, no-overwrite and
  image-only uploads, and returns an advisory `maxBytes`. **`max_file_size` is an
  upload-preset option, not a signable upload parameter.** Configure the
  Cloudinary upload preset(s) with `max_file_size` matching the folder ceilings
  (avatars 1 MiB; feed/view-once/message images 5 MiB; stickers 2 MiB). Both
  clients also pre-check file size. Without the preset setting, the provider-side
  byte ceiling is not enforced — this is a documented deployment requirement.

## Paystack / coins

Membership is purchased with coins already in the wallet. Existing Paystack
coin-purchase settlement remains service-only and reference-idempotent; this
change does not add a direct fiat membership checkout and does not alter coin
purchase receipts.

## Realtime

Migration 001/003 add `membership_accounts`, `membership_subscriptions`,
`membership_usage` and `verification_badges` to the `supabase_realtime`
publication (idempotent). Own-read RLS still applies; no service credential is
exposed. Both apps refresh membership on realtime + focus/AppState.

## Rollout steps (staging first)

1. Snapshot the staging database. Confirm dashboard-era drift (tables/RPCs created
   outside migrations) before applying; this checkout could not inspect a live
   project.
2. Apply migrations 001 → 004 in order inside their transactions.
3. Configure Cloudinary preset `max_file_size` and the expiry cron secret/schedule.
4. Run `npm run test:membership` and `npm run test:membership:parity`, plus the
   existing suite and both TypeScript checks.
5. Smoke-test: Free → Premium → Gold, renewal, expiry, permanent chat unlock,
   photo/hint/feed/call gates, Blue/White application + admin approval, legacy
   badge preservation, and admin authorization.
6. Promote to production only after approval. No destructive migration is used;
   rollback is by restoring the snapshot or applying compensating migrations
   (the new tables/RPCs are additive, but badge/profile sync and replaced legacy
   verification RPCs are not trivially reversible).

## Configurable defaults flagged for review

- Membership period: **30 days** (`membership_config.period_days`).
- Free cycle: calendar month UTC.
- Activity thresholds: Blue 7 days, White 30 days.
- Legacy NULL verification expiry: preserved as `infinity` pending review.
- Hint fallback price 4 coins; permanent paid chat unlock 40 coins; Free chat
  photo 10 coins (legacy-compatible).

## Verification outcomes (this checkout)

Recorded against branch `arena/01759d2b-whisper`, HEAD `94a57a8`, with the
presentation/auth/wallet-copy fixes applied:

- TypeScript: web `tsc --noEmit` 0 errors; native `tsc --noEmit` 0 errors.
- Production web build (`npm run build`): exit 0, including the four SQL
  prebuild checks (`build.log`).
- Membership PostgreSQL suite (`npm run test:membership`): 20/20 pass against
  a disposable embedded PostgreSQL 18 cluster, covering photo initial/replayed/
  premium sends, free voice, wallet serialization and replay idempotence.
- Membership parity (`npm run test:membership:parity`): 4/4 pass.
- Root runner (`node run-all-tests.mjs`): 62/72 pass. The 10 failing commands
  all reproduce at the untouched HEAD baseline — zero new failures, and
  chat-bubble-system (previously the only new failure) now passes. profile-timeline
  keeps only its pre-existing badge-prop assertions, now updated to exact-badge
  userId props without weakening identity enforcement.
- Native suite: 1158 pass / 104 fail out of 1262. Comparison against the
  untouched-baseline native run: 104 failures common to both, 0 new, 0 resolved.
  The 11 new failures found earlier (wrapper/auth/stale-copy area) are gone.
- ESLint on changed web TS/TSX files: 3 errors / 10 warnings, all three errors
  reproduce at HEAD (callGate set-in-effect, notifications setTab-in-effect,
  public-feed refs during render); none introduced by this change.
- Privacy contract preserved: migration 001 `send_chat_photo` and free
  `send_voice_note` both insert literal `is_view_once=true` server-side; the
  photo client cannot override it; retries replay the original message. Native
  static test asserts the migration/server invariant rather than a client flag.

## Known gaps / blockers

- No live Supabase project was available; migrations 001 → 004 have not been
  applied to any project, and migration drift / RLS interactions with
  dashboard-created objects must be verified on staging first.
- Cloudinary provider-side byte ceiling depends on preset `max_file_size`
  configuration; the sign route's maxBytes is advisory only.
- Native EAS builds, real-device call/upload checks and Paystack sandbox
  settlement have not been run; they need staging validation before promotion.
- The repository's older web/native suites retain pre-existing failures
  (10 root commands, 104 native tests); compare against the original checkout
  before treating those as migration rollback signals — the membership-specific
  checks all pass.
