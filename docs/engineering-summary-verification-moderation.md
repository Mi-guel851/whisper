# WHISPER — Verification, Moderation & Scoped Rate Limiting: Engineering Summary

Branch: `arena/01a0aa38-whisper` · Base: `e524e86` · Date: 2026-09-16
Implementation of the *Revised Production Specification* on the existing codebase. Nothing was rebuilt; all pre-existing functionality (calls, chat, coins/Paystack, feed, friends, admin) is preserved.

---

## 1. What changed at a glance

- **41 files changed, +5,283 / −185** vs. base commit.
- **1 new migration** (`supabase/migrations/202609160001_verification_and_moderation.sql`, 1,532 lines, sections V1–V13, idempotent, non-destructive, ends in `commit`).
- **16 Postgres functions** created/redefined (see §3).
- **11 new API routes** (see §4), **2 new admin pages/panels**, verification modal + badge components, moderation engine, server rate limiter.
- **New test file** `tests/verification-moderation.test.mjs` wired into `npm test`.

### New files

| Path | Purpose |
|---|---|
| `supabase/migrations/202609160001_verification_and_moderation.sql` | All schema, RPCs, RLS, grants |
| `lib/moderation/engine.ts` | Server moderation pipeline (normalization, obfuscation detection, blocklist) |
| `lib/serverRateLimit.ts` | Service-role rate limiter wrapper around `consume_action_rate_limit` |
| `lib/cooldownText.ts` | Client-safe "Try again in 1 minute 42 seconds" formatter |
| `lib/verification.ts` | Client helpers: status/apply APIs, verified lookups, friend states |
| `app/api/verification/apply/route.ts` | Paid application (100 coins) |
| `app/api/verification/status/route.ts` | Own status + history |
| `app/api/verification/expire/route.ts` | Vercel cron sweep (service-role secret + path token) |
| `app/api/admin/verifications/route.ts` | Admin queue reader (tabs/pagination) |
| `app/api/admin/verifications/[id]/approve/route.ts` | Admin approval |
| `app/api/admin/verifications/[id]/reject/route.ts` | Admin rejection (reason ≤200) |
| `app/api/admin/blocked-keywords/route.ts` | Keyword list + create |
| `app/api/admin/blocked-keywords/[id]/route.ts` | Keyword update/delete |
| `app/api/friends/request/route.ts` | Friend request send with 2-minute cooldown |
| `app/admin/verifications/page.tsx` | Admin review dashboard |
| `components/verification/VerifiedBadge.tsx` | Compact "✓ Verified" badge |
| `components/verification/VerificationModal.tsx` | Apply/status modal (all UI states) |
| `components/admin/BlockedKeywordsManager.tsx` | Keyword CRUD panel |
| `tests/verification-moderation.test.mjs` + `tests/verification/*` | Behavioral tests + source guards |

### Modified files (notable)

`app/api/coins/feed-post/route.ts` (cooldown + moderation + 280/600 limits + featured gating), `app/api/coins/reply/route.ts` (same cooldown action), `app/friends/page.tsx` + `app/public-feed/page.tsx` (cooldown countdown UI, friend-state refresh), `app/profile/page.tsx` + `app/u/[username]/ClientPage.tsx` (badge + modal entry), `components/feed/*` (badge on cards, 600-char composer), `components/ProfileCard.tsx`, `components/dashboard/DiscoverPeopleCard.tsx`, `components/NotificationActivityList.tsx` (verification notification icon), `components/admin/AdminShell.tsx` (nav), `app/admin/moderation/page.tsx` (keywords panel), `lib/feed.ts`, `app/globals.css`, `package.json`, `vercel.json` (cron), `tests/dashboard-redesign.test.mjs`.

---

## 2. Verification flow (paid application + admin approval)

**The central invariant: paying coins buys a *review*, never a badge.**

1. **Apply** — `POST /api/verification/apply`: session validated (`supabase.auth.getUser`), user id taken from the session (never the body), then `purchase_verification_application(auth.uid())` RPC:
   - row-locks the profile (`FOR UPDATE`) to serialize racing taps,
   - rejects if already verified or already pending,
   - atomically debits 100 coins (`balance >= 100` guard, else `insufficient_coins`), inserts the pending application, ledger row (`coin_transactions`, `spend`, −100) and the "application submitted" notification — all in one transaction. The **partial unique index** `UNIQUE(user_id) WHERE status='pending'` is the final double-submit backstop: a second insert rolls back the entire purchase, coins included.
   - Success message shown to the user: *"application submitted… under review"* — never "verified".
2. **Review** — admin opens `/admin/verifications` (Pending tab), sees applicant info, coin balance/payment confirmation, application history; Approve/Reject each require a two-step confirmation dialog; reject reason optional, ≤200 chars, sanitized in the RPC itself.
3. **Approve** — `approve_verification_application(app_id, admin_id)` (service-role only): locks application + profile, sets `status='approved'`, `activated_at=now()`, `expires_at=now()+interval '1 month'` (a calendar month, since 202610300002), sets `profiles.is_verified=true` + `verification_expires_at`, sends the 🎉 notification, writes `admin_audit_logs`.
4. **Reject** — `reject_verification_application(app_id, admin_id, reason)`: status `rejected` + sanitized reason, notification with the reason, audit log.
5. **Expiry** — Vercel cron (`0 0 * * *`) hits `GET /api/verification/expire` (guarded by `CRON_SECRET` + service role) → `expire_verifications()`:
   - 24-hour "expiring soon" notices (deduplicated by the existing `notifications_user_type_source_uniq` index),
   - everything past expiry: `is_verified=false`, application → `expired`, notification.
   - **Defense in depth:** the UI never trusts the boolean — every badge render re-checks `verification_expires_at > now()`, so a late cron run cannot keep a badge alive.
6. **Reapply** — rejected/expired/none states all show "Apply & Pay 100 coins" again; expired users re-pay (no manual extension exists anywhere).

### UI states (`VerificationModal`)

`none` · `pending` ("Under review") · `active` ("Verified until [date]") · `rejected` (reason + Apply Again) · `expired` (reapply). All async operations have loading states; the modal is keyboard-accessible (Esc to close, focus handling, aria labels).

### Badge rendering rule (everywhere)

Badge renders **only** when `is_verified AND verification_expires_at > now()`, and the flag is always read from server-computed sources: `my_verification_status()`, `user_is_verified()`, `verified_author_ids()` (batch, capped at 200 ids), or the feed RPCs' `author_verified` column. No client ever computes or caches verification.

---

## 3. Database: tables, functions, RLS

### New tables

| Table | Notes |
|---|---|
| `verification_applications` | `status` pending/approved/rejected/expired; `amount_paid CHECK = 40`; partial unique index on pending; CHECK constraints enforce "approval requires full window", "reviewer requires reviewed_at"; updated_at trigger |
| `rate_limits` | `user_id`, `action_key`, `attempt_count`, `window_start`, `blocked_until`; `UNIQUE(user_id, action_key)`; **no IPs stored**; RLS on, zero policies (client-invisible) |
| `blocked_keywords` | keyword (unique, 1–100 chars), category, severity block/review, active; RLS on, zero policies; seeded with a starter blocklist |
| `moderation_events` | append-only: content_id, content_type, user_id, action (allowed/blocked/hidden/flagged/restored), category, confidence, reason |

### Altered tables

- `profiles` += `is_verified boolean default false`, `verification_expires_at timestamptz`, protected by the `guard_profile_verification` trigger (errcode `WH003`): any direct SQL write to those two columns outside the approval/expiration RPCs is rejected.
- `public_feed_posts` += `hidden` (moderation removal; rows kept as evidence, excluded from every reader and from the RLS select policy), `featured` (verified-only, written only by `set_post_featured`); body CHECK raised to 600 chars.
- `notifications` type CHECK now includes `'verification'`.

### Functions (16)

**User-callable:** `purchase_verification_application`, `my_verification_status`, `user_is_verified`, `profile_is_verified_by_username` (anon-reachable for shared `/u/[username]` links), `verified_author_ids` (≤200 ids), `set_post_featured` (server checks live verification), `accept_friend_request` (recipient-only), `friend_states_for` (≤100 ids).

**Service-role only** (`auth.role() is distinct from 'service_role'` → errcode 42501): `approve_verification_application`, `reject_verification_application`, `expire_verifications`, `consume_action_rate_limit`, `admin_verification_queue`, `admin_set_post_hidden`.

All are `SECURITY DEFINER` with `SET search_path = public` (no search-path hijack), grants scoped explicitly (`revoke all … from public, anon[, authenticated]` then narrow grants), inputs validated, verdict rows locked `FOR UPDATE` to serialize concurrent reviews.

**Redefined readers:** `public_feed_page` and `public_feed_thread` keep their 202609070001 ranking logic and add exactly three things: `not p.hidden` everywhere, plus `featured` and server-computed `author_verified` output columns.

---

## 4. API routes

| Route | Auth | Behavior |
|---|---|---|
| `POST /api/verification/apply` | session | Calls purchase RPC; safe error messages only (insufficient coins → *"You don't have enough coins. Top up in the coin store."*) |
| `GET /api/verification/status` | session | `my_verification_status()` passthrough |
| `GET /api/verification/expire` | `CRON_SECRET` header + service role | Expiry sweep |
| `GET /api/admin/verifications` | `requireAdmin` (JWT + allowlisted email + PIN) | Queue via `admin_verification_queue(status, limit, offset)` |
| `POST /api/admin/verifications/[id]/approve` | `requireAdmin` | Approval RPC + audit |
| `POST /api/admin/verifications/[id]/reject` | `requireAdmin` | Rejection RPC + audit |
| `GET/POST /api/admin/blocked-keywords` | `requireAdmin` | List/create keywords (audited) |
| `PATCH/DELETE /api/admin/blocked-keywords/[id]` | `requireAdmin` | Update/deactivate/delete (audited) |
| `POST /api/friends/request` | session | Rate-limit check → existing `send_friend_request` RPC |

All privileged routes resolve the user id from the validated Supabase session — never from request bodies. All use `handleAdminError`/safe JSON errors; Postgres errors and moderation rules never reach clients.

Admin authorization is the **existing** model: validated session + allowlisted email (`mfonisobassey851@gmail.com`, `basseyaniekeme43@gmail.com`) + constant-time PIN comparison, service-role client server-only. No username-based checks were introduced.

---

## 5. Verified privileges

1. **Badge** — profile, `/u/[username]`, feed posts/replies, people cards ("Mike ✓", compact `VerifiedBadge`).
2. **600-char public posts** — client (`VERIFIED_BODY_LIMIT` in the composer) **and** server (the feed-post route re-checks live verification before allowing >280; replies stay 280 for everyone; DB CHECK caps at 600).
3. **Featured placement** — verified authors may flag one of their posts via `set_post_featured`; the RPC re-checks live verification, and the feed reader surfaces `featured` server-side.
4. **Prominent profile presentation** — gradient verified chip + featured styling on the public profile card.

**Verification never bypasses moderation.** The feed-post route runs the moderation engine for every author regardless of verification state — asserted explicitly in tests.

---

## 6. Moderation pipeline

Every public post/reply (`/api/coins/feed-post`, incl. legacy `/api/coins/reply`):

1. Session validation → 2. sanitize (trim, strip markup/control chars, collapse whitespace) → 3. length validation → 4. **moderation engine** → 5. publish / reject / publish-flagged.

**Engine layers** (`lib/moderation/engine.ts`):

- `normalizeText`: Unicode NFKD accent-folding, lowercasing, leetspeak map (`0→o, 1→i/l, 3→e, 4→a, 5→s, 7→t, $→s, @→a`), 3+ char repeats collapsed to 2.
- `collapseFully`: a second variant with *all* 2+ repeats collapsed to 1 (catches "kyyyyss" → "kys").
- Built-in regex patterns (threats, slurs, spam) tested against both forms.
- Blocklist matching: keywords canonicalized through the same pipeline at load; word-boundary matching on normalized and full-collapsed forms; packed (separator-stripped) forms for 4+ char keywords; a separator-aware regex layer (`k[^a-z]+y[^a-z]+s`) catches spaced/dotted initialisms like "k.y.s". Rules cached; falls back to a built-in list if the table is unreadable.
- Verdicts: `block` → HTTP 400 + `moderation_events(blocked)` + the single safe message *"Your post was removed because it violates Whisper's community guidelines"*; `review` → publish but `flagged` event (admin can hide via `admin_set_post_hidden`, which keeps the row as evidence); otherwise `allowed` event.

No rule names, matched keywords, or internal details are ever returned to the client.

---

## 7. Rate limiting (scoped exactly as specified)

Only **two actions** are rate-limited: `friend_request` (5 per 10 min) and `feed_post` (6 per 10 min). Exceeding either starts a **2-minute cooldown** stored in `rate_limits.blocked_until` — server state only, never React state/localStorage/cookies, no IPs.

- Enforced via `consume_action_rate_limit` (service-role RPC) inside `/api/friends/request` and `/api/coins/feed-post` (after session validation, before any spend or insert).
- Response: **429** with `{ error: "rate_limited", retry_after_seconds: N }`.
- UI: live countdown — *"Try again in 1 minute 42 seconds"* — driven by a `cooldownRemaining` seconds counter seeded from the server response and ticked by a 1s interval (no client-side deadline computation), cleared on 0.
- **Not rate-limited** (verified by inspection + tests): messaging, hints, reactions, AI replies, streaks, calls, coins. The pre-existing IP-based anti-abuse limiter (`rate_limit_windows`, 202608120001) and its AI-reply limiter were left intact — they are a different mechanism and were not part of the broad system the spec replaces.

---

## 8. Security audit checklist

| Item | Status |
|---|---|
| RLS enabled on every new table, default deny, explicit policies | ✅ `verification_applications` (own-row SELECT only); `rate_limits`, `blocked_keywords`, `moderation_events` — RLS on, **zero policies**, all grants revoked from public/anon/authenticated |
| Service-role key server-only | ✅ Only in `lib/supabase/admin.ts` (server); no `NEXT_PUBLIC_*` service vars; never returned by any route |
| Session-verified user id on every privileged route | ✅ All new routes use `auth.getUser()`; body-supplied ids never trusted (RPC double-checks `auth.uid() = user_id`) |
| Coins server-controlled | ✅ All mutations via SECURITY DEFINER RPCs with `SET search_path = public`, row locks, ledger rows |
| Paystack webhook HMAC-SHA512 | ✅ Pre-existing `lib/paystack/signature.ts` (`createHmac('sha512')` + `timingSafeEqual`), unchanged and verified present |
| Admin authorization server-side | ✅ `requireAdmin` = JWT + allowlisted email + constant-time PIN (existing pattern, reused) |
| Audit log for admin actions | ✅ Approve/reject audited inside the RPCs (`admin_audit_logs`); keyword CRUD + hide/restore via `logAdmin`/RPC |
| Profile verification columns tamper-proof | ✅ `guard_profile_verification` trigger rejects direct writes (errcode WH003) |
| Input sanitization | ✅ Trim/markup-strip/control-char strip/whitespace collapse in feed route; reject-reason sanitized + 200-char capped in the RPC |
| No Postgres errors / internal rules leaked | ✅ All error paths return fixed safe strings |
| Security headers | ✅ Pre-existing in `next.config.ts`: CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` — unchanged, still build-verified |
| No raw IPs in rate-limit tables | ✅ `rate_limits` stores only `user_id` + action state |
| Anonymous sender identities unaffected | ✅ Verification touches only public-facing badge/limits; no message-author disclosure paths added |
| Realtime subscriptions cleaned up | ✅ No new subscriptions; existing unsubscribe patterns untouched |
| Reduced motion | ✅ All new animations are Framer Motion opacity/translate with `useReducedMotion` respected (badge/modal) |

---

## 9. Tests actually executed (honest report)

Executed in this sandbox, all passing:

1. `./node_modules/.bin/tsc --noEmit` — **clean, zero errors**.
2. `npm run build` (Next.js production build) — **compiles successfully** (final run after the last route edit).
3. `npm test` — **all 13 test files pass, 429 assertions**, including the new `tests/verification-moderation.test.mjs`:
   - behavioral moderation tests against a stubbed admin client (clean text allowed; "kill yourself", leet variants like "k1ll yours3lf", dotted "k.y.s", elongated "kyyyyss", spaced initialisms blocked; review-severity keywords flagged not blocked; verified users *not* exempt),
   - `formatCooldown` formatting ("1 minute 42 seconds" etc.),
   - source guards: migration constraints/RLS/revokes/grants present; "no badge after payment" slice checks on the modal/badge/routes; cooldown wiring present on both rate-limited routes.
4. Targeted ESLint on every new/modified file of mine — **0 errors, 0 warnings**.
5. Full `npm run lint` — **7 errors, all pre-existing in files this change never touched** (`app/choose-platform`, `app/signup`, `components/AppUrlHandler`, `lib/calls/callSession` ×2, `lib/supabase/client`); 35 warnings likewise pre-existing (`<img>` usage, unused vars).

**Not executed (limitations, stated plainly):**

- **No Postgres instance exists in this sandbox** — the migration was validated by careful review, not by applying it to a live database. The notification dedup index it relies on (`notifications_user_type_source_uniq`) was verified to exist in migration `202609100004`.
- **No live Supabase/Paystack credentials** — end-to-end flows (apply → admin approve → badge → cron expire) were not exercised against a real backend.
- The existing `npm test` suite contains source-text guards; `tests/dashboard-redesign.test.mjs` was updated to reflect the new `sendFriendRequest` client helper.

**Recommended before rollout:** apply the migration to a staging database first (`supabase db push` or psql), confirm the cron route responds, and smoke-test apply/approve/reject/expire with two test accounts.

---

## Addendum — 2026-09-17 (free-tier chat, no-cron expiry, redesign)

**Chat free tier** (`202609170001_chat_free_tier.sql`): text messages up to 500 characters (`FREE_MESSAGE_LIMIT`, mirrored client + DB) are free between friends / pending-request senders; the existing 40-coin per-conversation unlock is now the upgrade for unlimited lengthy messages, photos and voice. Enforced server-side by the rewritten `direct_messages` insert policy (free arm requires `media_url is null` and `char_length(content) between 1 and 500`); new predicate `can_send_free_message` (relationship/block/ban arms, no unlock). Composer shows a live free-length meter and unlock upsell instead of a hard paywall.

**No Vercel cron** (free-tier Vercel): `vercel.json` crons removed. Verification expiry now rides on traffic via `lib/serverVerificationSweep.ts` (throttled 5 min/instance, pre-check then `expire_verifications()`), wired into `/api/verification/status`, `/api/verification/apply` and the admin queue route. Correctness never depended on the cron: every badge predicate re-checks `verification_expires_at > now()`. Calls were reconfirmed free and cron-independent (caller-side finalization + lazy `start_call_log` sweep; `/api/calls/sweep` remains available but unscheduled).

**Redesign**: hero now uses a product render of the phone (`public/assets/phone-hero.png`, feathered into the #0a0814 backdrop with radial glow + floating glass proof cards) instead of the CSS-built mockup; dashboard and landing gain a soft gradient + fine fractal-noise grain (`.surface-grain`, `.dashboard-shell .dashboard-ambient` tint). Existing bento/testimonials/steps sections kept; responsiveness unchanged (float cards hidden below `sm`).

**Executed**: tsc clean · full `npm test` all pass · `npm run build` compiles · targeted ESLint 0 errors on touched files. Migration validated by review only (no Postgres in sandbox), as before.


## Update 2026-09-19 (202609190005)

- Application price is now **100 coins** (`amount_paid` check accepts 40 for historical rows and 100 going forward).
- **Auto-renew**: `profiles.verification_auto_renew` + `verification_applications.auto_renew`. Set at apply time via `purchase_verification_application(target_user, auto_renew)` or later via `set_verification_auto_renew(enabled)`. `expire_verifications()` charges 100 coins and opens a fresh pending application for opted-in users when their badge expires; if the wallet is short it notifies instead and charges nothing.
