# Android notification-sound audit — 2026-10-29

## Status

A concrete channel-deletion bug was found and removed. The native changes in this checkout are **not yet verified by an Android build, phone, emulator, actual playback, or deployed backend**. They are a source-level repair with mocked and host-JVM coverage, not proof that every device will play the chosen sound. No backend, database, web app, or shared web functionality was changed. The separate background-delivery investigation and its remaining limitations are in [ANDROID-FCM-AUDIT-2026-10-29.md](ANDROID-FCM-AUDIT-2026-10-29.md).

## Path from a choice to a sound

1. `app/notification-sounds.tsx` chooses one of `whisper_chime`, `ring_burst`, `send_snap`, `silent`, or `custom` for direct messages, missed calls, friend requests, or public activity. `lib/notificationSounds.ts` stores the per-installation choices and imported-file metadata in AsyncStorage.
2. With a registered token, the client calls the existing, owner-checked `set_device_custom_sound_version` and `set_device_notification_sounds` RPCs. The source migrations store the version and allowlisted choices on that installation's `device_tokens` row. Tokens and filenames are not intentional diagnostic output.
3. The inspected `notify-on-notification` function reads each device row. `_shared/pushPayload.ts` maps the route and choice to an Android `data.channelId`: for example, `messages_ring_burst_v3`, `messages_silent_v3`, or `messages_custom_v4`. An unselected category uses its default `*_chime_v3` channel; custom version zero uses the category default. This describes the checked-in source, not proof of what is deployed.
4. The existing direct-FCM/Expo native path receives that ID and builds a notification. Android 8+ plays the channel's sound, not an individual notification's requested sound. Android 7 has no channels. A ringing call is intentionally separate: the existing `whisper_incoming_calls_v2` channel and phone ringtone remain in charge; the Calls choice is for missed-call alerts.

## Findings and changes

### Proven source defect: valid channels were deleted

`lib/push.ts` previously created the server's v3 channels, read each back through Expo, and deleted it unless `channel.sound` contained the raw resource basename. Expo SDK 57's `ExpoNotificationsChannelSerializer` reports an audible resource as **`"custom"`**, the default system sound as `"default"`, and silence as `null`; it does not return the resource name. A correctly created `ring_burst.wav` channel therefore failed the check. A subsequent push whose ID is missing falls through Expo's builder to its fallback channel, commonly producing the system sound. This establishes a source-level cause, not which path affected a particular phone.

The schema-4 initialization reasserts the existing server-targeted v3 channels and no longer deletes any of them based on Expo's opaque readback. New Silent channels pass an actual `null` sound instead of replacing it with `"default"`. Raw WAVs remain bundled and protected from resource shrinking. Android can restore the old settings of a deleted channel when the same ID is recreated, so this is not by itself a reliable repair for an already-poisoned channel.

### Existing channels and user settings

On Android 11 / API 30 and later, the new native builder helper can route a known, apparently untouched channel whose sound is the system fallback to a local `<original>_soundfix1` channel with the intended bundled sound, or silence. A recognized old imported `file://` channel can similarly be moved to a grantable content URI. This keeps the server's v3/custom IDs unchanged, does not delete the old channel, and does not deliberately increase importance. The helper requires unmodified-looking importance, sound, lock-screen, vibration, lights, audio attributes and other settings; it respects the system's user-set sound/importance flags. The corrected channel has its own Android settings and is labelled `(corrected)`.

**This migration is deliberately conservative.** It does not repair unknown, missing, blocked, user-modified, differently configured, or unreadable channels. On Android 8–10 the helper cannot reliably distinguish an old app error from a user's sound setting, so it leaves existing channels alone. An affected user may need to set the sound in Android's matching Whisper notification channel, or explicitly set up an imported sound again. No channel should be deleted to force the change; review Android settings instead. New installs and never-created channels use the corrected creation parameters, subject to actual device testing.

### Imported files and synchronization

- New imported-sound channels use Expo FileSystem's non-exported `FileSystemFileProvider` content URI rather than a private `file://` path. Immediately before a post, the native helper validates that the URI names a real file in this app's `notification-sounds` directory and grants read access to Android/SystemUI; it refreshes these scoped grants after reboot. Existing user-selected channel sounds are not overwritten. Vendor players and actual access/playback must be tested; a backend `synced` result is **not** a playback guarantee.
- Failed or interrupted setup can leave immutable channels behind. The app now persists a reserved version before creation and never reuses it on retry. It retains the prior active local file/version when setup fails, keeps any account registration for a retry, and avoids a second unlock purchase for a previously registered sound. The server-side unlock and actual billing were not exercised here.
- Local read/modify/write operations are serialized; full two-RPC syncs share a separate queue. Sync reads the latest saved state when its queue runs and sends a usable custom version before the choices. If the selected file or channel is unavailable it sends version zero and reports incomplete sync, so the checked-in sender falls back rather than targeting an absent custom channel. A failed storage read does not overwrite server choices. The settings screen distinguishes saved locally, incomplete sync, and an unregistered phone, and its local test refuses a missing imported file/channel.
- The version and preferences are **two independent RPCs**, not an atomic database transaction. A push during the interval, a partial failure, a network timeout whose server-side outcome is unknown, or a change from another process can still observe an intermediate/stale state. Retry and compare the actual device row; a fully ordered cross-client guarantee would require coordinated server changes outside this task.
- The sound state and imported-file list remain installation-wide, as before, not separately namespaced per signed-in account. The server setters authenticate and target the caller's token row, and account sound selection checks ownership, but a different account using the same installed app can still see/inherit local sound choices or files. Account-specific isolation needs a separate product/migration decision; it has not been claimed or verified here.

On Android 7, the guarded remote builder maps known built-in channel choices to the corresponding raw sound or silence and preserves vibration, foreground muting and the separate ringing-call path. The local test supplies its own pre-O sound. Imported notification sounds are restricted to Android 8+ and are rejected before the unlock flow on Android 7.

## Validation performed

| Check | Result / boundary |
| --- | --- |
| `npm test` | Full native suite: **1,061/1,061 passed** after the clean prebuild, including client/server ID agreement, real JS state/sync logic against mocked storage/notifications/RPCs, stale-ID recovery model, failure/retry and token tests, and existing call/privacy/action contracts. Mocks do not prove Android or FCM behavior. |
| `npm run typecheck` | Passed. |
| `npm run test:sounds-jvm` | Passed with a temporary Java 17 **runtime** and Kotlin 2.1.20 compiler. It compiles the actual `WhisperSoundChannels.kt` against platform stubs and exercises conservative repair, Silent, user settings, URI grants, and fallback. A host-JVM class-loading check also exercises the pre-O path without the Android 8 channel class. A second stub test compiles the actual patched Expo base/notification builders against stubs and exercises routing, pre-O sound/vibration, foreground mute, actions, and ringing. None is an Android SDK build. Set `JAVA_HOME` and `KOTLIN_HOME` to repeat. |
| `npm run test:push-jvm` | The earlier FCM helper/presentation stub tests also passed; not a device test. |
| Clean Expo SDK overlay and second apply | A fresh installed Expo 57.0.22 source copy was patched once; the second apply was unchanged and the generated helper exactly matched the native source. The earlier file-only manager patch upgrades in place. |
| Offline Android clean prebuild | Passed in both default and `WHISPER_R8=1` modes. All three WAVs and the exact helper appeared in generated/native dependency sources; release-style shrinking was enabled with keep rules for all three WAVs, and a second plugin apply was a no-op. Required public build variables were absent. Prebuild does not compile an APK or prove shrinker output. |
| `npm run check:ota`; `git diff --check` | Passed. App version/runtime is **1.2.2**, Android `versionCode` is **8**. With the global `appVersion` policy this also starts a new iOS OTA runtime; old runtimes do not receive its updates. Native Kotlin changes require a new binary. |
| `npm run apk` | Stopped at preflight: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` and `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` were unset. No Android SDK or full build JDK was available either. **No APK was built or verified.** |

## Phone-test matrix — all outstanding

Use an authorized test account, non-sensitive test messages and a correctly configured, properly signed new build. Allow notifications, set an audible notification volume, and start with DND off. A picker preview uses the media player; the two-second **Test notification** exercises only a local message notification and does not prove server sync or FCM delivery. For each remote case, select the sound, use the screen's sync check, then have a second account send the relevant alert. Record OS/device, app version, category, selected sound, displayed channel and whether the result was actually heard. Do not collect raw tokens, message content or unfiltered logs.

| Case | What to verify on a real device |
| --- | --- |
| Fresh Android 8+ install | Each built-in sound and Silent for messages, friend requests, public activity and missed calls; correct visible notification, expected vibration, local test and real FCM push. |
| Upgrade with prior deleted/incorrect channels, Android 11+ | A previously untouched wrong-default channel is reasserted or conservatively routed to `(corrected)`; the chosen tone/Silent works. Verify a channel explicitly muted, blocked, or manually changed remains respected. |
| Upgrade on Android 8–10 | Reasserted valid channels still work; wrong immutable channels remain unchanged. Manually select the intended sound in the matching Android Whisper channel without deleting it, then retest. |
| Android 7 | Remote and local built-in chime, burst, snap and Silent; check vibration and foreground mute. Imported setup must refuse before purchasing. |
| Imported MP3/M4A/WAV/OGG on Android 8+ | Import, preview, unlock/setup, select a category, local test and real push; test missing file, failed channel setup and a free retry. Verify the old active sound remains after failure. |
| Restart/reboot and OEMs | Retest imported sounds after process death, reboot and first unlock, including a different manufacturer. Confirm the provider grant and system ringtone player actually read the file. |
| Offline and competing choices | Change choices quickly, disconnect/reconnect, retry sync, and compare the phone's sanitized token-row preferences/version with the resulting remote sounds. Partial RPC failures must not be called success. |
| Separate devices and account change | Different devices keep their own token rows and versions; token refresh and sign-out affect only the relevant installation. Test account switches with awareness that local sound state is installation-wide. |
| System overrides | App/channel notification permission, channel importance, user-changed sound, silent mode, DND and volume must remain effective. A selected Silent sound must not suppress desired vibration. |
| Functionality regression | Full/Sender-only/Hidden previews, grouping, Reply/Mute/tap navigation and call Answer/Decline/ringing/cancel still work; a live call uses the phone ringtone, not the missed-call sound. |
| Background delivery | Repeat foreground, background, lock screen, Doze, recents swipe and reconnect cases in the separate FCM audit; sound repair does not prove the older delayed-delivery issue fixed. |

If the local test works but a remote push uses another channel, compare the checked-in/deployed sender and the token row's allowlisted sound key/version without exposing the token; if both choose the expected channel but audio is wrong, inspect that channel's Android setting, volume/DND and provider-grant/player behavior. Do not uninstall an existing app to reset channels without backup and explicit consent: uninstalling removes local data. `adb install -r` also requires the existing app's signing certificate.
