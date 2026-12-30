# Native incoming calls, ringback and timing

Current implementation: 2026-10-31 (native 1.2.5 / Android version code 11). This supersedes the
older 2026-10-20 description of a looped caller tone and 60-second native ring.

**2026-12-26 (native 1.4.2 / versionCode 24):** the native lifecycle gained an
authoritative Kotlin call-state machine (`WhisperCallStateMachine`), server-decided
voice/video labelling with caller avatar on the lock-screen surface, JS media-phase
mirroring, and Infinix/XOS guidance. See `ANDROID-NATIVE-CALLING-2026-12-26.md`.
The code and automated tests below do **not** prove behavior on a phone. No
Android/iOS binary, emulator, device or live push test was available here.

## Caller and timeout

- After a native outgoing call is reserved, the outgoing screen starts a
  **30-second** wall-clock deadline, including microphone setup. If unanswered,
  the caller attempts to record `missed`, sends an end signal and tears down.
  A timely answer stops ringback before asynchronous SDP work; a late answer or
  app resume after the deadline cannot resurrect the expired call.
- The old ringback used a native loop, while Expo Audio's `remove()` only
  unregisters the player. Ringback now explicitly **pauses before release** on
  answer, cancellation, decline, busy, failure, sign-out and teardown. The
  bundled 30-second WAV repeats the existing one-second-on/two-seconds-off
  cadence ten times without native looping. Delayed load seeks into the clip;
  slow seeks are retried and ultimately fail silent. This finite clip is an
  additional native backstop if JavaScript timers are suspended.
- The tests exercise terminal transitions, slow loading/seeking and delayed
  timers with mocked audio, network and WebRTC. Native scheduling, audio focus,
  clock changes, suspension during setup and OEM behavior still require device
  testing; strict wall-clock silence on every device is not guaranteed.

## Recipient, verification and actions

- Native in-app incoming rings use the same 30-second limit, measured from the
  earlier of the local/notification timestamp and the verified server start.
  Duplicate delivery may shorten, never extend, an existing deadline. If the
  user answers before the deadline, call setup may continue after it.
- When a call ID is present, `call_logs` must still say `ringing` and its
  conversation, caller and callee must match the invitation and signed-in
  account. Delayed verification is invalidated by account/session changes and
  notification-row retirement. Terminal updates for an older call ID do not
  end a newer call in the same conversation. Legacy ID-less offers retain a
  compatibility path and cannot receive the same server-ID verification.
- Notification Answer/Decline waits for verification and is applied only to the
  matching incoming call. A live tap is not also stashed for later replay. If
  the provider is not yet signed in/listening, a single account-scoped stash
  is serialized with reads; an interrupted read can be claimed by a replacement
  provider. Ownerless old-format stashes are discarded rather than replayed
  into an unknown account; the notification-row lookup is the fallback.
- Android dismissal is requested by call ID on answer and terminal paths, and
  a native timeout bounds the notification. Push delivery, dismissal and the
  phone's actual audio behavior are still controlled by the OS.

## Android: lock screen, other apps and ringtone

The Android prebuild plugins request a high-importance `CATEGORY_CALL`
notification using AndroidX **CallStyle**, native Answer/Decline response
intents, an insistent sound, the dedicated `whisper_incoming_calls_v2` channel,
and a full-screen intent. A duplicate call-id update uses only-alert-once. The channel
requests the phone's **system default ringtone URI** and ringtone audio usage;
pre-channel Android uses a corresponding fallback. The channel is created
before notification construction and re-asserted on app launch/resume without
resetting the user's channel choices.

This means an incoming call **can request** interruption while another app is
open or the screen is locked; it is **not a guarantee that the phone wakes or
that the call UI appears over every app**. Android version, full-screen-intent
and notification permission/settings, device policy, foreground state, Focus /
Do Not Disturb, silent mode, battery restrictions, force-stop, push delivery and
OEM behavior can all alter the result. Modern Android can show a heads-up
notification instead of opening a full-screen activity. The full-screen intent
now targets an unexported, call-specific native activity with wake/show-when-locked
flags. It shows only the permitted caller name and Answer/Decline, not the main
app or chats. Its immutable intent carries the notification's original deadline;
it finishes when that deadline passes or the call notification disappears. Its
buttons forward Expo's existing response intents, and the native response handler
dismisses the ringing row before waiting for JavaScript/session verification.
The authenticated answer/decline operation remains in the call provider. Android
may require unlocking before opening the main app. The actual ringtone follows the channel's
OS/user configuration, not an unconditional app override.

On Android 11+, a known app-created incoming channel with a notification beep or
incorrect audio usage is routed to `whisper_incoming_calls_v3`, using the system
ringtone and `USAGE_NOTIFICATION_RINGTONE`. An explicitly user-changed sound or
importance, and a disabled channel, are preserved. No channel is deleted. Message,
missed-call and other alert channels use their app-selected bundled/imported sound,
not this ringtone. Native sound-channel resolution now creates missing built-in
channels before a background post, repairs eligible system fallbacks even when
their lock-screen visibility is PRIVATE, and replaces unstable numeric app resource
URIs with named resources. Other channel settings are copied to the corrected
channel. Imported files retain scoped FileProvider grants, refreshed on delivery.
Existing channel migration needs Android 11's user-set flags; older devices keep
existing choices. Newly created built-in channels work on Android 8+.

These are **native** changes. Build and distribute 1.2.5 after a clean Android
prebuild; an OTA delivered to 1.2.4 cannot add them. `runtimeVersion: appVersion`
separates the new binary from incompatible older OTAs. There is no server channel
rename or SQL migration in this repair. The feed-performance PR can merge separately.

The native notification timeout uses the remaining part of a 30-second window
from FCM's **send time**, and clearly stale call pushes are dropped. FCM send
time is not necessarily the call's server start; dispatch delays, missing
timestamps and clock skew can make native presentation differ from JS/server
timing. `setTimeoutAfter` and `FLAG_INSISTENT` also need real-device validation.

## iOS: lock screen, other apps and ringtone

The existing server uses a normal, time-sensitive APNs alert with the configured
notification sound/category. iOS may show a banner or lock-screen alert and may
wake the display according to user settings and OS policy. Notification
permissions, Focus, silent mode and delivery still apply.

**PushKit/CallKit status — scaffold only, not a working VoIP path.** A prebuild
scaffold exists: `plugins/withWhisperCallKeep.js` adds `voip` to
`UIBackgroundModes` and injects a PushKit registry into the app delegate
(`plugins/callKeepPatches.js`, Swift and Objective-C templates) that reports an
incoming VoIP push to CallKit via
`RNCallKeep.reportNewIncomingCall(..., fromPushKit: true)`, and
`lib/calls/callKeep.ts` wraps `react-native-callkeep` on the JS side. But the
chain is not connected end to end:

- The VoIP token from `pushRegistry(_:didUpdate:for:)` is stored only in
  `UserDefaults` under `whisper.voipToken` on the device. **It is not uploaded**
  — there is no token table/RPC for it and no JS reads it back — so the server
  has no VoIP token to send to. (The token is also no longer written to the
  device log; the `NSLog` of the raw token was removed from both templates.)
- **No VoIP push is ever sent.** The call path sends the ordinary APNs alert
  described above; there is no APNs VoIP send (`.voip` topic) anywhere in the
  backend.
- The injected Swift/Objective-C has not been compiled or device-tested in this
  environment, and the JS-side CallKit answer/decline flow has not been
  verified against a real PushKit delivery.

So today a locked, backgrounded or killed iOS app gets an ordinary
time-sensitive notification — **not** the system incoming-call screen over
other apps, and not a continuous phone-selected ringtone. Do not describe iOS
locked-call behaviour as CallKit parity until the blockers below are done and
device-tested:

1. Upload the VoIP token (storage + authenticated RPC, keyed to the account,
   refreshed on rotation, revoked on sign-out).
2. Send a real APNs VoIP push from the call path to that token, with the
   payload the delegate expects (`callUUID`/`callId`, `callerName`/`handle`).
3. Verify CallKit answer/decline from the system UI joins/ends the actual
   WebRTC call, including from a killed process.
4. Compile and test on a physical iPhone: locked, backgrounded, killed,
   Focus/silent, duplicate and cancelled calls.

## Cross-client and server mismatch

Only `whisper-native/` changed. The existing web caller still waits **45 seconds**
and the web incoming window is **60 seconds**; the backend stale-call sweep and
Android FCM call TTL remain **60 seconds**. A web caller may therefore still be
ringing after a native recipient's 30-second window has closed, and a delayed
push may disagree with the original server start. Cross-client uniformity needs
a separately authorized web/backend change and coordinated rollout. The
60-second server sweep remains a backstop if a client cannot settle its call.
The call-log formatting module also has a separate stale-history threshold; it
is not the native ringing deadline.

## Repair verification (2026-10-31)

- 80 selected Node cases passed across eight files, including 10 new call-alert
  contract checks and the existing Android integration, notification channel,
  notification flow, CallKeep manifest, action-core, call-log-format and system
  integration checks. These use source checks or platform mocks.
- Builder, base-builder and response-handler patches applied idempotently to
  separately fetched Expo upstream source. This is an anchor compatibility check,
  not validation against installed SDK packages or a Kotlin compilation.
- The optional host-JVM channel/builder fixtures were updated for the new behavior.
  They were **not executed**: this workspace has no Kotlin compiler configuration.
  The Android SDK, native build, physical phone, project dependencies and parts of
  the repository's baseline assets/migrations were also unavailable. Broader suites
  could not complete; no full-suite or Android playback pass is claimed here.
- Before shipping: compile/prebuild the native release, then check foreground,
  background, killed-process (not force-stop), locked/unlocked and Doze delivery;
  phone-selected ringtone, message built-ins/imports, silent/vibrate/DND, explicit
  channel overrides, duplicate pushes, Answer/Decline, caller cancellation and
  the 30-second timeout. Confirm the narrow lock-screen activity retires and never
  reveals the main app before the user opens it. Test Android 16 and an older API.

## Earlier verification record (2026-10-29)

- Native suite: **1022/1022 passed**, including actual session/provider logic
  with mocked network, audio, storage and native boundaries; TypeScript passed.
  Focused tests cover finite WAV cadence, pause/release, answer, timeout,
  suspension, stale/foreign call IDs, notification actions, account changes,
  interrupted stash reads and Android plugin upgrade/idempotence.
- Offline Expo Android/iOS prebuild completed. Generated Android source contains
  the 30-second remaining-time and stale-FCM guards, and the manifest requests
  full-screen-intent permission. The plugins also applied cleanly and
  idempotently to a fresh, unmodified `expo-notifications` 57.0.22 package.
  Fresh local Android/iOS Metro exports completed and included the finite WAV.
  **None is a Gradle/Xcode compilation or device test**; local public
  Supabase/Paystack configuration was absent.
- Android/Apple autolinking resolution excludes the staged Observe native
  modules and includes Expo Image. No telemetry is enabled or claimed.
- Root `npm test` still fails an outdated OTA-command assertion, and a separately
  run root feed test has an outdated image-prop assertion. Temporary diagnostic
  copies corrected only those expectations and passed their remaining checks;
  the real root suite has not passed. The separate root SQL suite is blocked by
  a missing baseline migration. See the reliability and Observe handoffs.

## Required device/release checks

After explicit authorization, authenticate to the **existing** EAS project and
verify its production environment before building. On real Android and iOS
phones, repeat caller/callee combinations: foreground, background/another app,
locked/screen-off, cold start, and force-stop where supported; test permission,
full-screen settings, sound/channel choices, silent/Focus/DND and battery modes.
Measure unanswered timing, listen through and after timeout, answer near the
boundary, decline, cancel, busy, failure, sign-out, reconnect, account switch,
delayed pushes and repeated calls. Verify two-way audio and no residual ring or
notification. Include web-to-native and native-to-web cases to expose the timing
mismatch. Record OS versions and sanitized evidence; do not declare parity or
bug-free behavior from mock tests.
