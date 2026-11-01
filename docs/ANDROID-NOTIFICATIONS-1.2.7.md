# Android notification renderer 1.2.7

A new APK alone did not establish that the native notification renderer owned every delivery. The following paths were still capable of bypassing or defeating it:

- Firebase auto-displays mixed `notification` + `data` payloads in the background. That path bypasses Whisper's sound channels, avatar and CallStyle. Older/unknown token platform values could still receive such payloads.
- Native category fallback recognized only friend requests. Older message/call payloads could reach the generic notification style instead.
- Conversation shortcuts and MessagingStyle Persons still used the app icon or had no sender icon. Android can prefer those icons over `setLargeIcon`, so adding a badged large icon did not fix the conversation portrait.
- A sound-repair guard rejected channels with a user-set importance even when the sound itself was an app-created system fallback. A call channel with a low app-created importance could also remain below heads-up priority.

## Change

The Android FCM service normalizes legacy types/categories and strips Firebase's automatic-display flag before SDK dispatch, while retaining message fields and the existing pre-first-unlock privacy gate. Android deliveries use data rendering; only explicitly iOS registrations receive an FCM alert block. Ringing calls request the dedicated system-ringtone channel regardless of the in-app missed-call sound.

The native builder resolves local sound choices before Expo's system fallback, recognizes missing/legacy channel IDs, and uses Android CallStyle with Answer/Decline, the default ringtone URI, ringtone audio usage and an insistent bounded ring. Sound repairs retain importance, vibration and visibility, respect blocked channels and explicit Android sound overrides, and elevate only app-created low-priority ringing channels.

Messages pass the anonymous portrait into MessagingStyle Person and the conversation shortcut as well as the large icon. Android draws its app badge on that conversation portrait. Downloaded anonymous avatars have a bounded 32-image memory cache. If the avatar host is unavailable, a generated anonymous silhouette is used instead of a full app logo. Hidden-preview devices still receive no sender face or message text. Recent-message grouping and unread totals are retained.

Version 1.2.7 / Android code 13 separates this native build from the prior runtime. Notification extras and the on-demand delivery status identify the renderer as `whisper-android-notifications-7`. APK verification checks that the renderer marker and all three bundled notification sounds are present in the actual archive. EAS release APK builds run that verification in the success hook; development clients and AAB output have separate verification paths.

## Call delivery and navigation

Outgoing native call surfaces say **Calling…** until a recipient acknowledges presentation of this exact call ID. The sheet, minimized pill and Android ongoing notification share the copy. The receipt does not answer the call or start its duration. Foreground presentation acknowledges from Modal.onShow; Android background/cold presentation acknowledges after the native post, using the existing scoped installation lease. No account token is added to native storage. Participant realtime updates plus a bounded 1.5-second poll cover receipts that arrived before subscription. Stale/other-call receipts cannot switch the current attempt; terminal paths clear the poll and state. An older receiver, or one unable to return a receipt, can stay on Calling until it answers. Push-service acceptance never falsely says Ringing.

The chat header and call control paint before transcript/wallet/count reads. The control is disabled during friendship/block checks, then uses the existing seven mutual-day rule and server authorization. Friends supplies the peer ID and reuses cached conversation IDs for navigation, without treating either as permission. Duplicate chat-open taps are guarded.

The root native-stack wrapper reserves a transition work window on mount, before Android emits transitionStart. Shared cache hydration and Friends refreshes use the cancellable idle queue, with native completion and bounded fallback release. Calls, auth and delivery do not enter this queue. Friends follows the web reference: compact identity/counts/search/tabs, gradient selection, and single-row request actions with pending/date details. Discover suggestions do not hold the friends roster loading.

## Web For You recovery

Recommendation failures previously rejected an initial load without clearing its spinner. Expired sessions, invalid results, timeouts and transient errors now recover through the normal For You reader. Ranking has a five-second budget and fallback reads eight seconds. Guest/general reads and optional likes also have deadlines. A complete failure clears loading and offers Retry; failed pagination retains existing posts. An optional profile read no longer holds the first feed page. The earlier pull-to-refresh, responsive column and impression fixes are consolidated in this PR.

## Rollout

1. Apply `supabase/migrations/202611010009_call_delivery_receipts.sql` to the linked Supabase project. Include `202611010008_deduplicate_feed_exposures.sql` for the consolidated impression fix. The new receipt migration is required for background delivery confirmation.
2. Deploy Supabase Edge Functions `notify-on-notification` and `notify-new-direct-message`, including the updated `_shared/pushPayload.ts`. No new secrets are added.
3. Deploy the web build. Vercel handles the feed changes; it does not apply SQL or deploy Edge Functions.
4. Build a clean **1.2.7 Android APK** from this PR. Install over the existing app, open it once, and retain the selected sound. OTA alone cannot add the native changes.
5. Test background/locked DMs and multi-message bursts, and an incoming call with the receiver online and offline. Calling must change to Ringing only on recipient confirmation, then Connecting/elapsed duration on answer. Verify ringtone, portrait, Answer/Decline, caller cancellation and the 30-second timeout. Normal ring volume, notification permission, channel settings and full-screen call access still apply. The app does not override silent mode, DND or blocked channels.

Confirm the existing `/api/calls/turn-credentials` deployment returns `turnConfigured: true` for a signed-in call. Calls across restrictive mobile networks need the existing TURN configuration (static TURN, Cloudflare, or the mint service). This workspace has no production credential binding, so the live relay configuration was not verified here. Relay secrets belong on the server, never in the APK.

The native compatibility path handles older mixed payloads too, but both sender functions should be deployed for a consistent contract. An old APK cannot install these patches through an OTA update.

## Validation limits

`node tests/android-notification-renderer.test.mjs` executes payload classification, live/missed call channel selection and code-generation integration against the installed Expo module. Native notification policy and sound reliability suites exercise settings, preview privacy and patch idempotence. APK verifier fixtures accept a current renderer with sounds and reject an old renderer or missing sound. Web/native TypeScript checks also run. Executable call lifecycle checks cover receipts, wrong/late IDs, cancellation, answer and timeout; PostgreSQL checks cover callee authority, scoped leases, revocation, idempotence and terminal/expired calls. Feed recovery and navigation queue tests also run.

These checks do not demonstrate physical ringtone playback or an OEM's final banner layout. This workspace has no connected Android phone or Android SDK, and the optional Kotlin compiler download was unavailable, so a full Android build and device audio/lock-screen test have not been performed here. The APK artifact hook runs after the real EAS native compilation; it is not a replacement for the phone checks above.
