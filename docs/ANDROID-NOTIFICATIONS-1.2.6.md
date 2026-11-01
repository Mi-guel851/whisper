# Android notification renderer 1.2.6

A new APK alone did not establish that the native notification renderer owned every delivery. The following paths were still capable of bypassing or defeating it:

- Firebase auto-displays mixed `notification` + `data` payloads in the background. That path bypasses Whisper's sound channels, avatar and CallStyle. Older/unknown token platform values could still receive such payloads.
- Native category fallback recognized only friend requests. Older message/call payloads could reach the generic notification style instead.
- Conversation shortcuts and MessagingStyle Persons still used the app icon or had no sender icon. Android can prefer those icons over `setLargeIcon`, so adding a badged large icon did not fix the conversation portrait.
- A sound-repair guard rejected channels with a user-set importance even when the sound itself was an app-created system fallback. A call channel with a low app-created importance could also remain below heads-up priority.

## Change

The Android FCM service normalizes legacy types/categories and strips Firebase's automatic-display flag before SDK dispatch, while retaining message fields and the existing pre-first-unlock privacy gate. Android deliveries use data rendering; only explicitly iOS registrations receive an FCM alert block. Ringing calls request the dedicated system-ringtone channel regardless of the in-app missed-call sound.

The native builder resolves local sound choices before Expo's system fallback, recognizes missing/legacy channel IDs, and uses Android CallStyle with Answer/Decline, the default ringtone URI, ringtone audio usage and an insistent bounded ring. Sound repairs retain importance, vibration and visibility, respect blocked channels and explicit Android sound overrides, and elevate only app-created low-priority ringing channels.

Messages pass the anonymous portrait into MessagingStyle Person and the conversation shortcut as well as the large icon. Android draws its app badge on that conversation portrait. Downloaded anonymous avatars have a bounded 32-image memory cache. If the avatar host is unavailable, a generated anonymous silhouette is used instead of a full app logo. Hidden-preview devices still receive no sender face or message text. Recent-message grouping and unread totals are retained.

Version 1.2.6 / Android code 12 separates this native build from the prior runtime. Notification extras and the on-demand delivery status identify the renderer as `whisper-android-notifications-6`. APK verification checks that the renderer marker and all three bundled notification sounds are present in the actual archive. EAS release APK builds run that verification in the success hook; development clients and AAB output have separate verification paths.

## Rollout

1. Deploy Supabase Edge Functions `notify-on-notification` and `notify-new-direct-message`, including their updated `_shared/pushPayload.ts`. This is separate from Vercel deployment and APK compilation. No new secrets or database migration are added by this PR.
2. Build a clean **1.2.6 Android APK** from this branch after merging. Install over the existing app, open it once, and retain the selected sound. OTA alone cannot add the native changes.
3. Test a background and locked-screen DM, a short multi-message burst, a fresh incoming call, Answer/Decline, caller cancellation and the original 30-second timeout. Verify the chosen sound and portrait; the call must use the current phone ringtone. Check normal ring volume, notification permission, channel settings and full-screen call access on the device. The app does not override silent mode, DND or a blocked Android channel.

The native compatibility path handles older mixed payloads too, but both sender functions should be deployed for a consistent contract. An old APK cannot install these patches through an OTA update.

## Validation limits

`node tests/android-notification-renderer.test.mjs` executes payload classification, live/missed call channel selection and code-generation integration against the installed Expo module. Native notification policy and sound reliability suites exercise settings, preview privacy and patch idempotence. APK verifier fixtures accept a current renderer with sounds and reject an old renderer or missing sound. Web/native TypeScript checks also run.

These checks do not demonstrate physical ringtone playback or an OEM's final banner layout. This workspace has no connected Android phone or Android SDK, and the optional Kotlin compiler download was unavailable, so a full Android build and device audio/lock-screen test have not been performed here. The APK artifact hook runs after the real EAS native compilation; it is not a replacement for the phone checks above.
