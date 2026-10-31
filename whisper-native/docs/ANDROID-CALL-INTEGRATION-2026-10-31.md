# Android call integration — 1.2.3 (version code 9)

## Behavior changed

CallKeep's Android self-managed `setup()` can resolve `false` after normal
registration. Whisper previously treated that value as failure and skipped
reporting incoming calls. Readiness now checks ConnectionService availability
and the registered phone account. A refused account or setup can be retried.
Outgoing sessions also register with Telecom; connected and terminal states
update the same UUID. Pending setup and late native connection events cannot
resurrect an ended call. System actions must match the current UUID.

Dialing activates voice communication routing before ringback and microphone
capture. The generated `WhisperCallAudio` bridge selects `STREAM_VOICE_CALL`
for hardware volume keys while the call is active, restores the Activity's
previous volume stream on teardown, and reattaches after Activity recreation.
Android ringback uses a finite native ToneGenerator on the voice stream,
instead of Expo media playback. It stops on answer/end and expires without
depending on JavaScript timers. iOS retains its existing audio path.

Realtime-only incoming calls now create the same tagged notification as FCM,
using the system ringtone channel and existing native call notification
presentation. An already presented FCM notification is reused. Concurrent
local presentation is deduplicated; cancellation during presentation removes
the late notification even if scheduler cancellation fails. A small native
deadline record preserves the original 30-second ring expiry when JavaScript
suspends. No second incoming ringtone player is introduced.

The ongoing service declares `microphone|phoneCall` and the corresponding
phone-call foreground service permission, with a phoneCall-only fallback
while microphone access is being requested. Android can still refuse a start.

## Build boundary

This changes generated Kotlin and the Android manifest. Install a new APK/AAB;
an OTA update cannot supply these native capabilities. `app.json` is 1.2.3,
Android version code 9. The existing `runtimeVersion: { policy: "appVersion" }`
keeps this JavaScript update separate from older installed binaries.

Use the repository's normal dependency installation and Android/EAS release
workflow, including prebuild so both plugins generate their new sources.
For the existing internal APK profile: `eas build --platform android --profile production`.
No APK was built or installed in the implementation workspace.

## Validation and release checks

The new dependency-free Node regression suite executes the actual TypeScript
call adapter and notification helper with mocked native boundaries. It covers
self-managed setup, outgoing/active/end state synchronization, registration
races, account retry, duplicate delivery, original deadlines, cancellation
races, native generator output, and the Android ringback path. Generator tests
check patch idempotency and source contracts; they do not compile Kotlin.

Run `node --test tests/android-call-integration.test.mjs` from whisper-native.
The existing CallKeep, audio migration, and native regression suites also run
without installed packages. Full TypeScript/React tests, Expo prebuild, Gradle
compilation, and real-device tests require the normal installed toolchain.
The SDK migration suite cannot complete here because installed native package
metadata is missing.

Before release, verify on real Android 13–16 devices:

- Incoming calls with Whisper open, backgrounded, locked, and cold-started;
  Answer/Decline, caller cancellation, original timeout, and duplicate
  realtime/FCM delivery. No notification or ringtone should remain afterward.
- Outgoing calls: volume keys show call volume during dialing and connected
  audio; ringback stops on answer, timeout, failure, and immediate hang-up.
- Earpiece/speaker switching, wired/Bluetooth devices, minimize/resume, Activity
  recreation, permission refusal/regrant, and interruption by a cellular call.
- After termination, media volume behavior returns and later calls work.

Notification permission, full-screen intent permission, silent/DND settings,
user channel choices, force-stop, OEM battery restrictions, and OS account
availability still apply. The app does not override these controls. Cold FCM
ring presentation remains native; Telecom registration in this implementation
occurs when the JavaScript call provider starts. The existing manually managed
audio route policy is retained; automatic mid-call headset routing is not added.
Physical-device verification is required before claiming WhatsApp-like parity.
