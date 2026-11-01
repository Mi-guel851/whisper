# Feed, inbox notification and account stability rollout

This update hard-hides the closed feed drawer and releases stalled navigation holds if an animation completion is lost. The Android feed header uses an opaque themed surface. The tab dock retains one native blur targeted to its active scene. Public feed images default to disk caching, quote lookups are batched, inline reply previews are small, and inline thread caches are limited to 12. FlashList v2 owns cell sizing; obsolete v1 sizing and layout props have been removed.

Native and web timelines page through history with a 1,000-root client window. The window advances instead of stopping at the cap. Replies never enter the root timeline through local publish events or stale cached rows. Conversations have chronological cursor pages of 100, arbitrary-depth ancestry resolved by PostgreSQL and iterative native flattening. Shared reply links remain in their actual conversation; inaccessible parents do not promote children to posts. Reply counts change on submission and roll back on failure. Native offline content remains available. Pull-to-refresh and returning to the feed request a fresh recommendation session online; the web also refreshes when the browser tab becomes visible again.

Dashboard post totals are aggregated in PostgreSQL instead of downloading every post. Discover paints a cached anonymous people rail and makes new candidates available before optional mutual-friend counts complete. The chat reaction pill has a one-pixel rim with less padding and overlap.

## Deployment order

1. Apply the existing `202611010003_reliable_feed_impressions.sql` migration if it has not already been applied. Then apply, in order:
   - `202611010004_public_conversation_pages.sql`
   - `202611010005_operator_ban_immunity.sql`
   - `202611010006_verification_event_notifications.sql`
   - `202611010007_payment_credit_guards.sql`
2. Deploy Supabase Edge Functions `notify-on-notification` and `notify-new-direct-message`. Both bundle `_shared/deviceTokens.ts` and `_shared/messageSnapshot.ts`. Keep the existing unified notification database delivery trigger and retries enabled. The old DM webhook sender skips notifications already owned by the unified path.
3. Deploy the web app. Keep `PAYSTACK_SECRET_KEY` server-side: it is the provider's webhook HMAC key as well as the payment verification key. `PAYSTACK_WEBHOOK_SECRET` is no longer accepted for Paystack signatures. No payment/provider/service-role secret belongs in Expo public variables.
4. Build and install a **new Android APK/AAB**. The notification builder, grouping and local sound-policy changes are native config-plugin changes; an OTA update alone cannot install them. Run the normal clean Expo prebuild/native build so the plugin updates expo-notifications.

Vercel does not automatically apply database migrations or deploy Edge Functions. This workspace has no production Supabase/payment credentials or Android test device, so these rollout steps have not been executed here.

## Expected notifications

DMs use one Android notification identifier per conversation, anonymous sender identity and a generated avatar with a small Whisper badge. The expanded MessagingStyle keeps five recent unread previews plus the full unread total (`+N`), including when FCM collapses a burst. Additional messages inside the short burst window update that notification quietly. Android controls the collapsed/expanded banner layout. Preview settings still govern which words, names and images may appear; hidden/sender-only devices receive no unread plaintext snapshot. Android's small status-bar icon remains the monochrome app icon.

The saved on-device sound policy is available to Android while JavaScript is stopped; missing optional token columns no longer discard the saved server sound choice. Incoming live calls retain the phone's ringtone and call channel. Sound/channel permissions, Do Not Disturb and explicit Android channel overrides still apply. An unavailable avatar host may temporarily use the app icon while keeping notification delivery prompt.

Verification submission, approval, rejection, expiry and badge removal have distinct durable notification identities, realtime inbox delivery and normal push delivery. Duplicate legacy procedure alerts converge on the same event identity. Existing expiry cron scheduling must remain enabled. Opening a verification notification opens the account's verification sheet.

Settings → Account → Change password reauthenticates the signed-in account and keeps it signed in after success. The two default operator email accounts cannot be banned through manual bans, three-strike moderation or GoTrue ban fields. Public content from those accounts still passes through moderation.

Payment callbacks are accepted only after provider verification and ownership/package/currency/amount checks. Credit is service-only, reference-bound and idempotent. Wallet/ledger client writes and legacy free-purchase/refund execution are revoked. A transient credit failure returns a retryable webhook error rather than losing the paid purchase.

## Verification

- `npm run test:stability`: 20,000 root-post traversal with a bounded 1,000-row window, 20,000 nested-reply flattening, reply count races, lost drawer completion, password ownership, sound-token fallback and unread DM scoping; payment callback/verification tests; actual PostgreSQL migration tests through PGlite.
- `npm run test:feed-views`: impression queue, guest/member transport, retries and analytics regressions.
- Native: `npx tsc --noEmit`; notification policy/sound tests, social feed tests and interaction workload tests.
- `prebuild` runs both SQL regressions before Next compilation.

The 20,000-row tests validate data retention/traversal, not Android frame rates. Test a release build on the affected Android 16 phone: repeated drawer opens, rapid image flings for 15–30 minutes, tab taps, offline/reconnect, nested reply submission/failure/retry, browser pull-refresh and a background/locked-screen DM burst. Confirm one conversation alert, correct `+N`, preview privacy, anonymous avatar badge and each chosen sound. Test a small real sandbox payment and duplicate callback before production release.

## Refresh, display-size and duplicate-view follow-up

Apply `202611010008_deduplicate_feed_exposures.sql` after the earlier migrations. It extends the overlap guard to 30 seconds and makes a delivery nonce idempotent across guest-cookie loss and account-token changes. Own-post views remain enabled and obey the same guard. A genuinely later new exposure can count; retries never add another view. The clients reuse one nonce across Home, feed and detail during that interval. An expired account token now retries instead of being recorded as a guest.

The bottom dock blur is restored on Android, with an opaque fallback until the active scene has registered its blur target. Phone content uses the available window dp width instead of a fixed 390dp frame; a 720dp reading cap applies on wider windows. Discover tile sizes respond to window width and text-size settings. No density multipliers or global font-scaling overrides are applied.

Manual pull refresh promotes new/unseen root posts (or a different available top card when no new posts exist), blocks pagination during the refresh and scrolls the committed list to the top. Ordinary paging keeps its visible-position anchoring. The web uses the same refresh-order helper and rejects stale page responses.

`npm run test:feed-regressions` executes refresh controller/ordering, responsive-width/font-scale, overlapping-surface nonce tests and the actual database deduplication migration. Test a release or compatible OTA on the affected phones at their normal and changed Display size/Font size settings; native blur appearance and physical touch/layout behavior still need device verification.
