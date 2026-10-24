# Master-craft notifications, lock-screen calling & background call management — reconfirmation

Date: 2026-10-24. Scope: `whisper-native/` only — the web application was read
for behaviour and **not modified** (`git diff HEAD -- . ':!whisper-native'` is
empty at the commit this document ships with).

This is the reconfirmation pass the master brief asked for. Its verdict, stated
plainly: **every section of the brief is already implemented as real native
engineering** — Kotlin patched into the prebuilt Android project through config
plugins, an Expo-module bridge for the call foreground service, data-only FCM,
MessagingStyle threads with RemoteInput reply, a full-screen-intent ringtone
channel, and a definer-RPC call log with RLS. Nothing in this pass needed to be
rebuilt; the work here was to re-prove it end to end and record the evidence.

---

## 1. Architecture summary

```
FCM (data-only, high priority)
   │
   ▼
expo-notifications FirebaseMessagingService  ←── patched at prebuild by
   │  · large icon falls back to data["image"]     plugins/withWhisperNotifications.js
   │  · notification policy file (preview mode,    plugins/withWhisperIncomingCall.js
   │    signed-in gate) read from disk in Kotlin   plugins/withWhisperCallService.js
   │  · MessagingStyle per conversation (tag id),  plugins/withWhisperAndroid.js
   │    Person senders, setNumber unread count
   │  · ringing-call pushes forced onto the
   │    `whisper_incoming_calls_v1` channel
   │    (sound = Settings.System.DEFAULT_RINGTONE_URI,
   │     CATEGORY_CALL, full-screen intent, FLAG_INSISTENT,
   │     60 s ring-window timeout, Answer/Decline actions)
   ▼
React Native (expo-router)
   · lib/push.ts                categories: message (Reply/Mark as read/Mute 8h),
                                call (Accept/Decline), friend request (Accept/Decline),
                                missed call (Call back/Mark as read)
   · lib/notificationActionRouter.ts + intentQueue   cold-start safe routing
   · lib/messageNotificationActions.ts               the real writes:
        reply  → lib/outbox.ts (one id per tap ⇒ idempotent; offline ⇒ queued,
                 "Reply saved. It will send when you're back online.", retried
                 oldest-first on reconnect; sent ⇒ conversation row dismissed)
        read   → participant-checked read-stamp column (ownership proof: a
                 conversation that is not yours has no column for you)
        mute   → 8 h conversation mute
   · lib/notificationPolicy(Core).ts   preview modes "full" | "sender" | "hidden",
        persisted (MMKV/AsyncStorage) + written to a JSON file in
        documentDirectory that the Kotlin policy reads before JS is alive
   · lib/calls/callSession.ts          the single call authority:
        incoming → connecting → in_call; declined / canceled / missed /
        failed / expired terminal; 60 s server ring window (expire_stale_calls);
        duplicate answer/decline rejected idempotently; stale rings never
        outlive their call; missed-call detection on expiry
   · lib/calls/callSurfacePolicy.ts    "a RING owns the screen" — status
        `incoming` alone presents the ring; `outgoing/connecting/reconnecting/
        in_call` never trigger the incoming overlay
   · components/calls/CallSessionProvider.tsx  re-asserts the ringtone channel
        on launch and every resume (the user's ringtone can change while
        backgrounded); keeps call state off ordinary UI renders
   ▼
Native call runtime (generated Kotlin, plugins/withWhisperCallService.js)
   · WhisperCallService — foreground service, foregroundServiceType
     "microphone|dataSync", ongoing call notification (name · subtitle ·
     elapsed · Mute/Unmute · End call), survives JS screen unmount; End call
     removes the service even if the RN bridge is gone
   · WhisperCallActionReceiver — notification buttons → module events
   · WhisperCallModule — Expo module bridge (emit/start/stop/mute) consumed
     by lib/calls/callForeground.ts
   · canUseFullScreenIntent() + openFullScreenIntentSettings() — Android 14
     honesty: without the grant the ring is a heads-up with Answer/Decline,
     and the notification-sounds screen says so and links to the setting
   · PendingIntents: FLAG_UPDATE_CURRENT | FLAG_IMMUTABLE
```

Audio: `react-native-incall-manager` (via `lib/calls/safeInCallManager.ts`)
owns audio focus, earpiece/speaker/Bluetooth routing and interruption
handling; WebRTC is `react-native-webrtc` with its official config plugin.
Signalling rides the existing Supabase realtime call topic — unchanged
contracts, unchanged session ids, no credentials in the client.

Call history: `public.call_logs`, written **only** by the definer RPCs
`start_call_log` / `set_call_video` / `end_call_log` and the server expiry
sweep; clients have no UPDATE grant. RLS limits reads to the two participants.
`call_type` (audio → video, one-way) and the total-ordering timeline index came
with migration `supabase/migrations/202610210001_call_type_and_timeline.sql`.
The web timeline reads the same rows — cross-platform synchronisation is the
database itself (see `docs/CALL-LOGS.md`).

Architectural decision, recorded: **no Telecom/`ConnectionService`.** The
brief allows it only "where justified"; Whisper is not the device dialer, its
calls are in-app WebRTC sessions, and the supported combination for that shape
is CATEGORY_CALL + full-screen intent + a `microphone|dataSync` foreground
service — which is what is built. No arbitrary overlay window is used and
SYSTEM_ALERT_WINDOW is not requested.

## 2. Verification run in this pass (executed, not claimed)

| Gate | Command | Result |
| --- | --- | --- |
| Native TypeScript | `./node_modules/.bin/tsc --noEmit` | exit 0, no diagnostics |
| Native suites (90 files, incl. `incoming-call`, `call-continuity`, `call-log-cards`, `notification-actions`, `notification-channels`, `notification-privacy`, `notification-policy`, `push-preview-privacy`, `push-sender-hardening`, `intent-queue`, `outbox-failed-retention`, `android-build`, `system-integration`) | `npm test` | **807/807 pass** |
| JS bundle | `npx expo export --platform android` | exported (hbc + metadata) |
| Web untouched | `git diff --stat HEAD -- . ':!whisper-native'` | empty |
| Root (web) suites | `npm test` in repo root | exit 0 |

Environment: no Android SDK, emulator or physical device exists in this
sandbox (`ANDROID_HOME` unset, no `adb`/`sdkmanager`), so no APK was built and
no runtime scenario could be executed here. The generated Kotlin has never
been compiled in this environment; its contract is asserted against the
installed `expo-notifications` sources by the test suites above, and
`npm run apk` / `npm run verify:apk` (see `BUILD-ANDROID.md`) are the paths
that compile it on a machine with the SDK.

## 3. Testing matrix (brief §12) — evidence per scenario

`PASS(static)` = pinned by an executed automated test/source assertion in this
sandbox. `BLOCKED(device)` = requires a real Android device; honestly not
claimed. Every blocked row names the test/doc that will show the truth on
device.

| # | Scenario | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Incoming call, app open | PASS(static) · BLOCKED(device) | `callSession` ring path + `callSurfacePolicy` ("a RING owns the screen"); `tests/call-continuity.test.mjs` |
| 2 | Incoming call, other app foreground | PASS(static) · BLOCKED(device) | data-only FCM → native builder (runs without RN); `plugins/withWhisperNotifications.js` policy patch; `tests/push-sender-hardening.test.mjs` |
| 3 | Incoming call, phone locked | PASS(static) · BLOCKED(device) | full-screen intent + `CATEGORY_CALL` + ringtone channel; Android 14 fallback documented in `docs/INCOMING-CALLS.md` §"WHAT THIS DOES NOT CLAIM" |
| 4 | Answer/Decline from notification | PASS(static) · BLOCKED(device) | `CALL_ACTIONS` category + idempotent first-answer-wins in `callSession` ("the first answer rejects the duplicate") |
| 5 | Call after long background | BLOCKED(device) | foreground service keeps the session; OEM force-stop honesty recorded in `docs/INCOMING-CALLS.md` |
| 6 | Call continuity, screen locked | PASS(static) · BLOCKED(device) | `WhisperCallService` (microphone\|dataSync) + InCallManager audio focus; `tests/call-continuity.test.mjs` |
| 7 | Termination, audio cleanup, missed call | PASS(static) · BLOCKED(device) | terminal-state table in `callSession`; service self-removal on End even without JS; `expire_stale_calls` writes `missed` |
| 8 | Outgoing calls without incoming overlay | PASS(static) | `callSurfacePolicy.ts`: only `incoming` maps to `ring`; `outgoing/connecting/...` are LIVE states, never the ring |
| 9 | Full / Sender only / Hidden previews | PASS(static) · BLOCKED(device) | `PREVIEW_MODES = ["full","sender","hidden"]`, policy file read in Kotlin before JS; `tests/notification-privacy.test.mjs`, `tests/push-preview-privacy.test.mjs` |
| 10 | Inline reply from notification | PASS(static) · BLOCKED(device) | `textInput` Reply action → `replyFromNotification` → outbox; `tests/notification-actions.test.mjs` |
| 11 | Offline reply + later sync | PASS(static) · BLOCKED(device) | queued with `status:"queued"`, one entry id per tap, reconnect drain; `tests/outbox-failed-retention.test.mjs` |
| 12 | Mark as read / Mute / View | PASS(static) · BLOCKED(device) | participant-checked read stamp; 8 h mute; tap → conversation deep link via `intentQueue` |
| 13 | Grouping, multiple conversations | PASS(static) · BLOCKED(device) | MessagingStyle keyed by `data["tag"]` (per conversation), `setNumber` unread count; cross-conversation bundling is OS-managed |
| 14 | Taps after cold start | PASS(static) · BLOCKED(device) | `intentQueue` + launch-notification response handling in `app/_layout.tsx`; `tests/intent-queue.test.mjs`, `tests/offline-cold-start.test.mjs` |
| 15 | Duplicate push / duplicate action | PASS(static) | FCM cancel-push dismisses by tag; `on conflict (call_id) do nothing`; first-answer-wins; outbox entry id idempotency |
| 16 | Call history after restart | PASS(static) · BLOCKED(device) | rows live in `call_logs`, never component state; conversation timeline reads them on open |
| 17 | Web/native call-history compatibility | PASS(static) | one table, one RPC contract, both clients read it; `docs/CALL-LOGS.md`; root `tests/call-log-cards.test.mjs` green |
| 18 | Permission denied / no full-screen intent / version diffs | PASS(static) · BLOCKED(device) | `canUseFullScreenIntent()` + settings deep link + on-screen warning; POST_NOTIFICATIONS denial falls back to in-app surfaces; `tests/incoming-call.test.mjs` |
| 19 | Reconnection / process recreation | PASS(static) · BLOCKED(device) | `reconnecting` state, network-loss recovery in `callSession`; policy file survives process death (disk, not memory) |
| 20 | Regressions (auth, messaging, calling, navigation) | PASS | full 807-test suite + root suite green at this commit |

## 4. Configuration required to ship (unchanged, restated)

* `google-services.json` — present in `whisper-native/`; the Firebase project
  must match the server's FCM sender. Server pushes must stay **data-only,
  high priority**, carrying `tag` (conversation id), `image` (sender avatar
  URL) and the category payload.
* `app.json` already declares: POST_NOTIFICATIONS, USE_FULL_SCREEN_INTENT,
  FOREGROUND_SERVICE (+MICROPHONE, +DATA_SYNC), RECORD_AUDIO,
  MODIFY_AUDIO_SETTINGS, WAKE_LOCK, BLUETOOTH(_CONNECT), CAMERA.
* Android 13+ users must grant notifications; Android 14+ grants
  USE_FULL_SCREEN_INTENT automatically only for calling/alarm-class apps —
  the app detects the denial and routes the user to the system setting.
* OEM battery optimisation (Xiaomi/Samsung/etc.) can still kill background
  delivery after force-stop; this is an OS limit, documented, not papered over.
* Supabase: migrations through `202610210001_call_type_and_timeline.sql`
  (plus `202610220001_repair_native_rpc_surface.sql`) must be applied.

## 5. Known limitations (honest list)

1. No device evidence exists from this sandbox — every BLOCKED(device) row
   above must be run through `BUILD-ANDROID.md` on a physical Android phone
   before release sign-off.
2. The generated Kotlin compiles only at `expo prebuild`/EAS build time; the
   anchor-validation in each plugin fails the build loudly if
   expo-notifications moves, which is the intended guard.
3. After a user force-stops the app, Android itself may block FCM delivery
   until the next launch — no client-side fix exists.
4. Group summaries across *different* conversations are left to the OS
   autobundle (4+ rows), the WhatsApp approach; there is no hand-built
   summary row.
