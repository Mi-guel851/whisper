# Android FCM notification audit — 2026-10-29

> **Historical FCM snapshot:** the version and test counts below describe the earlier FCM pass, before the sound work. The current checkout is app/runtime 1.2.2, Android versionCode 8; see [the notification-sound audit](ANDROID-NOTIFICATION-SOUNDS-2026-10-29.md) for the newer changes and validation. The background-delivery limitations below remain open.

## Status and scope

**The reported delay was not reproduced, and its cause is not confirmed.** This checkout contains native mitigations and diagnostic instrumentation, not a demonstrated permanent fix. No production message, deployed trigger, FCM response, APK, or Android device was available for end-to-end verification. Only `whisper-native/` was changed; the web app, database and Edge Functions were inspected but not edited.

The requested **system-renderable normal-message payload remains unimplemented**. Its source is the Edge Function, outside the authorized edit boundary. Simply adding an FCM `notification` block is not a safe native-only change: in the background Android/FCM may render it without running Whisper's renderer, which currently supplies the signed-out/preview policy, grouping, avatar and actions. An agreed server/client design and device testing are needed before switching delivery modes, including explicit duplicate prevention and a privacy-safe fallback. Silent read-dismiss and call-control packets would still need data-only delivery. This audit does not claim that data-only FCM is made as reliable as system-rendered notifications.

## Message path and evidence

This is a **source trace**, not an observed production transaction:

1. `lib/dms.ts:sendMessage` inserts a row in `public.direct_messages`. The `direct_message_notification_trigger` calls `public.notify_new_direct_message` (latest definition in `supabase/migrations/202610200001_notifications_never_block_writes.sql`), which finds the recipient and inserts a `notifications` row with the conversation, sender and route. That notification insert catches errors so it cannot roll back the message; a committed message therefore does not by itself prove an alert row exists.
2. `notification_push_trigger` / `public.deliver_notification_push` posts the row to `notify-on-notification` through the database's edge-function dispatch machinery. The idempotency migration `202610180003_notification_dispatch_idempotency.sql` claims a notification and records dispatch and per-target outcomes; actual deployed configuration and webhook state have not been checked.
3. The canonical function checks the recipient's push setting and conversation mute, fetches that recipient's `device_tokens`, and computes each device's Full/Sender-only/Hidden preview and sound channel. Android's HTTP v1 message is **high-priority data-only**: `data` plus `android.priority = "high"`, without `message.notification` or `android.notification`. Conversation-derived `collapse_key` values can coalesce pending messages. The sender does not set a DM-specific TTL. iOS uses an alert payload. This is direct FCM, not the Expo Push Service.
4. `_shared/fcm.ts:sendFcm` posts to FCM HTTP v1 and retries once on network failure, 429 or 5xx. Rejections judged stale are passed to token pruning. An accepted FCM request is not proof of device delivery or display. The success response's FCM message name is discarded, so the server record cannot currently be joined exactly to the new client FCM-id log. Per-target records use a truncated hash of each token, but rejected-response details are stored and must be treated as potentially sensitive; do not share raw logs or payloads.
5. On Android, Expo's `FirebaseMessagingDelegate` receives the message, handles silent call cancellation/read-dismiss controls, enforces Whisper's signed-in gate, and dispatches to `NotificationsService`. Background visible data-only messages go to Expo's native builder; the builder applies Whisper's local preview, conversation style, category, channel, icon and action policy. Foreground delivery goes through the JS notification handler. Taps and actions flow through `lib/push.ts`, `app/_layout.tsx` and the account-scoped notification action modules; a read on another device uses `notify-conversation-read` to send a silent dismissal by conversation tag.

### Findings, distinguished from the reported symptom

- **Plausible, unconfirmed lifecycle risk:** Expo SDK 57's presentation delegate previously launched an unscoped coroutine and returned before building/posting the notification. Its enclosing receiver's `goAsync()` work could finish first; process reclamation could therefore interrupt presentation. Its avatar downloader allowed 8 seconds each for connect and read. Source inspection establishes the risk, not that it caused this user's delay.
- **Confirmed source bug, not established as this delay's cause:** Expo inferred Expo Push transport whenever an FCM `body` looked like JSON. A direct Whisper message whose text was a JSON object or array could lose its complete routing map when converted for JS, affecting foreground suppression, taps or actions. The native patch now treats only `type=message` + `categoryId=whisper-message` as Whisper data in both request and response serializers.
- **Confirmed source registration gaps:** the previous client stored a new token before backend success and could report success after an RPC error. A failed launch attempt was marked complete for the session, and refreshed token registration did not resync sound preferences. These are repaired below, but no deployed backend or real token rotation was tested.
- **Server-side follow-up, outside scope:** the legacy `notify-new-direct-message` path skips when the canonical notification row is found. If it does execute, its call passes `{ message: ... }` to a helper that itself wraps its argument in `{ message: ... }`; source inspection therefore indicates a double-wrapped, invalid HTTP v1 body. Whether that legacy webhook is deployed or affects this report is unknown.
- **Server-side pruning follow-up:** `_shared/fcm.ts` classifies every HTTP 404 as stale without inspecting a structured FCM error, and `pruneTokens` does not check a resolved Supabase delete error. A project/endpoint-level 404 or failed delete could therefore produce misleading pruning telemetry. Validate actual FCM error details and pruning behavior before making server changes; do not use raw tokens in logs.

## Native changes

- `plugins/withWhisperNotifications.js` applies guarded, idempotent SDK patches at prebuild. Remote notification creation and `notify()` now finish inside the existing receiver's `goAsync()` lifetime; local/scheduled notifications retain Expo's original path. Optional network avatars use a maximum two-thread pool and a 1.2-second wait with default-icon fallback. This bounds the avatar wait, not every possible Android/IO operation. A signed-in policy check is repeated immediately before posting, but it is not an atomic guarantee across a rapid account switch or a failed policy-file write.
- The same plugin permits **visible Whisper message data only** through Expo's foreground JS handler; silent controls and call data retain the existing path. `lib/push.ts` recognizes both `conversationId` and `conversation_id` for open-conversation suppression. It also keeps the full routing data for JSON-looking message bodies. Native device behavior and duplicate avoidance still need testing.
- The existing message category retains Reply, Mark as read and Mute; tapping the row performs View/navigation. There was no separate Expo Android message **View** button in the inspected category, despite a View entry in the server's legacy `actions` data. A separate View button has not been added or device-verified. Call and missed-call categories are unchanged.
- `lib/push.ts`, `lib/pushToken.ts`, `lib/deviceSession.ts` and `lib/pushRegistrationRetry.ts` serialize token mutations and sign-out, check the expected account, persist only after accepted registration, limit cleanup to the old installation token and account, and resync preview and sound choices. An unrememberable token is rolled back on a best-effort basis. Foreground/reconnect retries are event-driven, throttled and stopped on account changes; there is no new polling loop or foreground service. Offline sign-out cannot guarantee server-side revocation; an unsuccessful local policy write or account switch while stale pushes are in flight remains a limitation.
- `lib/notificationSounds.ts` resyncs custom channel version **including zero**, avoiding a prior owner's stale version on token transfer, reports failed version sync, and defers rather than overwriting server preferences when local storage cannot be read. Settings reports an incomplete resync rather than a false success. Token-related diagnostics do not intentionally log tokens, payloads or message text.
- `app.json` moves app/runtime version from 1.2.0 to **1.2.1** and Android `versionCode` from 6 to **7**. Because runtime policy is global `appVersion`, this also starts a new iOS OTA runtime for future builds; existing 1.2.0 binaries do not receive 1.2.1 OTA bundles. An APK rebuild is required for the Kotlin changes.

## Checks performed

| Check | Result and limit |
| --- | --- |
| `npm test` | **1,045/1,045 passed.** Includes executable mocked registration failure, fallback, refresh, sign-out race, account switch, retry, permission, preview/sound and foreground-handler cases; sender helper retry/pruning and preview rules; and guarded plugin/source-contract tests. Mocks and source assertions are not device delivery. |
| `npm run typecheck` | Passed. |
| `EXPO_OFFLINE=1 npm run android:clean` | Passed with warnings that required public build variables are absent. Generated `android/` is ignored. A separate clean Expo 57.0.22 source overlay applied the plugin to 10 files and its second application returned unchanged. |
| `npm run test:push-jvm` | Passed with a temporary Java 17 runtime and Kotlin 2.1.20 compiler. It compiles the exact emitted reliability helper and patched presentation block **against test stubs**, and exercises post lifetime, signed-out recheck, diagnostic privacy/failure and bounded image fallback. It is not an Android SDK build. Set `JAVA_HOME` and `KOTLIN_HOME` to compatible local installations to repeat it. |
| `npm run check:ota` / `git diff --check` | Passed; OTA runtime reported as 1.2.1. |
| `npm run apk` | **Failed before compilation:** `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` and `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` were unset. A full Android SDK and Android build JDK were also not installed. No APK was produced or verified. |

### Required device scenarios — all still open

| Scenario | What was checked here | Device result |
| --- | --- | --- |
| Foreground, same and other conversation | JS behavior exercised with mocked notifications | Not tested on Android |
| Background for several minutes / Doze / locked screen | Receiver lifecycle and timeout exercised only with host stubs | Not tested |
| Swiped from recents / process killed | Source path inspected | Not tested |
| Airplane mode then reconnect | Event retry mocked; no FCM transport exercised | Not tested |
| Reboot before and after first unlock | No device or direct-boot proof | Not tested |
| Multiple messages, same/different chats, grouping/collapse | Payload and policy tests/source inspection | Not tested |
| Reply, Mute, Mark as read, View/tap, cold start and cross-device dismissal | Existing action/routing contract tests | Not tested |
| Full/Sender-only/Hidden, avatar fallback, sound channels | Preview/sound rules and stub fallback tested | Not tested on lock screen |
| Token refresh, multiple devices, sign-out/account switch, denied/granted permission | Mocked behavior, including an in-flight race | Not tested against deployed auth/FCM or Android |
| Incoming voice/video calls and call cancellation | Existing contract tests only | Not tested |

Swiping a task away is not the same as **force-stop**. Android generally does not deliver app broadcasts after an explicit force-stop until the user opens the app again; no application code can honestly promise otherwise. Similarly, credential-encrypted data and OEM battery/network restrictions can prevent delivery before the first unlock or alter timing. FCM high priority is not a universal guarantee and can be downgraded.

## Next diagnostic step

On an authorized test project and device, send one non-sensitive DM while recording its notification row id and timestamps. An operator can check that the row exists, then inspect `notification_push_dispatch` and `notification_push_targets` using privileged access: distinguish no row, skipped/no token, sender failure, FCM rejection and accepted send. Correlate approximate time and device's **hashed** target handle with the phone's `WhisperPush` diagnostics, not raw tokens. The successful server response currently does not retain the FCM message name, so this is not exact end-to-end correlation.

For the new build, `adb logcat -s WhisperPush:I '*:S'` restricts output to the new tag. Events include received id/kind/original and delivered priority/payload type, token-event occurrence, signed-out skip, post requested, or post failure. `post_requested` only means `notify()` returned; check app/channel permission and the actual shade separately. Do not collect or share unfiltered logs: Expo SDK debug-build logging can include the full data map and message content, and server rejection details may contain sensitive information.

Repeat with foreground, background, locked, recents-swipe, airplane/reconnect, reboot/unlock and multiple real devices. If there is no receiver event despite an accepted send, investigate FCM delivery, priority downgrade and device policy; if received but not posted, inspect gate/channel/exception; if posted but not visible, inspect notification permission, channel importance, DND and OEM settings. These are next steps, not observed outcomes.

## Build and install once prerequisites exist

1. Configure the three real `EXPO_PUBLIC_*` values in the ignored native `.env` (or the authorized EAS production environment); do not put credentials or tokens in chat. Install a full JDK and the Android SDK required by `BUILD-ANDROID.md`.
2. In `whisper-native/`, run `npm ci`, `npm test`, `npm run typecheck`, then the established `npm run apk` (or authorized EAS build). Verify the resulting artifact with `npm run verify:apk -- <apk>` and run the device matrix above. The local script documents debug-keystore signing; use the authorized release signing process for distribution.
3. Install a verified, correctly signed APK with `adb install -r <apk>`. An update must have the same application id and signing certificate as the installed build; a signature mismatch is not fixed by `-r`. Do not uninstall an existing app without a backup and explicit consent, because uninstalling removes local data.
