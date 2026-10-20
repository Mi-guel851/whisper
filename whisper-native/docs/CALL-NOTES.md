# Calls — continuity, notifications and the Android foreground service

This note is the contract behind `components/calls/CallSessionProvider.tsx`,
`lib/calls/callSession.ts`, `lib/calls/callForeground.ts` and
`plugins/withWhisperCallService.js`. It exists because the Android project is
generated at prebuild (it is not committed), so the service's real source lives
inside a config plugin and would otherwise be undocumented.

> **Honesty note.** None of the Kotlin below has been compiled or run. This
> working environment has no Android SDK, no JDK, no `adb` and no device or
> emulator, so `npm run apk` cannot execute here. What is verified is: the
> TypeScript bridge (`tsc --noEmit`), the generated source contract
> (`tests/call-continuity.test.mjs`), and the JS-side lifecycle wiring. Treat
> the device checklist at the bottom as required before a release.

---

## 1. Why a foreground service

A voice call is process-level work. When the user presses Home, opens another
app or locks the phone, Android may freeze or reclaim a background process —
taking the WebRTC peer connection and the audio session with it. The supported
answer is a foreground service with an ongoing notification:

* it raises the process priority while the call is live,
* it makes the `microphone` foreground-service type valid on Android 14+,
* it gives the user a way back to the call, or to end it, without hunting for
  the app,
* it lets the notification's chronometer advance natively, so JS does not have
  to wake every second merely to repaint a duration.

It is **not** a promise that a call survives everything. See §7.

## 2. One session, one service

`lib/calls/callSession.ts` exposes a single module-level singleton
(`export const callSession = new CallSession()`), mounted once by
`CallSessionProvider` in the root layout. Every screen — feed, DMs, profile,
settings — reads the same snapshot through `useSyncExternalStore`. There is no
per-screen call state and therefore no second WebRTC session to reconcile.

Rules the provider enforces:

* the service starts **only** for `outgoing | connecting | reconnecting | in_call`;
  an incoming ring is already carried by the server push;
* any other status (idle, ended, declined, missed, failed) stops the service;
* the provider's unmount stops it too, so a JS reload cannot leave a
  notification counting over a call nobody owns;
* `AppState` going `active` calls `callSession.checkHealth()` — it never
  hangs up. Regaining the foreground is not evidence that the call ended;
* hang-up, mute and expand all run through the engine, so the notification and
  the in-app pill cannot disagree.

## 3. The in-call pill is not in the Modal

**Root cause of the "call disappears when I navigate" reports:** the pill used
to be rendered *inside* the same full-screen `Modal` as the expanded call sheet.
A `Modal` is its own window; anything rendered in it is invisible to the rest of
the app, and its full-screen surface intercepts touches aimed at whatever is
underneath. Navigating pushed a screen behind the Modal, so the call looked gone
and the visible screen stopped responding.

Now they are siblings:

* the pill lives in a `View pointerEvents="box-none"` layer with explicit
  insets and `zIndex: 90`, outside any modal, so it stays visible over every
  route while letting taps through everywhere except the pill itself;
* the `Modal` is mounted only when the sheet is expanded (`showSheet`), and is
  unmounted — not merely hidden — when collapsed.

### 3a. Navigating away shrinks the call, automatically

The sheet is still a full-screen window while a live call is up, so reaching the
dock from it meant finding the minimize control first. A route change that
arrives from anywhere else — a notification tap, a deep link, a call-log row —
could not move at all.

`lib/calls/callSurfacePolicy.ts` now states the rule and the provider obeys it:
the first route change after a live call is expanded minimizes the call to the
pill. The call is untouched — same session, same mute, same timer, same
foreground service — only its surface changes. A **ringing** call is exempt: an
incoming call must stay answerable without hunting for it.

## 4. Native contract

Channel: `whisper_active_call` (`IMPORTANCE_LOW`, no sound, no badge,
`VISIBILITY_PUBLIC`).
Notification id: `7411`.

Actions emitted on the JS event `WhisperCallAction`:

| action | source | JS effect |
| --- | --- | --- |
| `mute` | "Mute"/"Unmute" button | `toggleMute()` on the engine |
| `end` | "End call" button | `hangUp()` — settles the call log and releases media |
| `open` | reserved (the body tap uses the launcher intent instead) | `expand()` |

Extras sent to the service by `WhisperCallModule.start(options)`:

| extra | type | meaning |
| --- | --- | --- |
| `name` | string | other participant, or "Whisper call" |
| `subtitle` | string | "Ringing…", "Connecting…", "Reconnecting…", or a duration |
| `startedAt` | number (epoch ms) | `0` while ringing; drives `setWhen` / `setUsesChronometer` |
| `muted` | boolean | which label the mute button wears |
| `conversationId` | string | for diagnostics; the notification itself does not deep-link |

Native sources written on every prebuild into
`android/app/src/main/java/<package>/calls/`:

* `WhisperCallService.kt` — service, channel, notification;
* `WhisperCallActionReceiver.kt` — the two action buttons;
* `WhisperCallModule.kt` — `NativeModules.WhisperCallService`;
* `WhisperCallPackage.kt` — registered via `add(WhisperCallPackage())` in
  `MainApplication.kt`; the plugin throws if that anchor is missing rather than
  shipping a build where the module silently does not exist.

Manifest entries added by the plugin: the four/permissions in §5, the service
with `android:foregroundServiceType="microphone|dataSync"`,
`android:stopWithTask="false"`, and the receiver, both `exported="false"`.

Every JS call is guarded: on iOS, in Expo Go, or in a build that predates the
plugin there is no native module, and these functions become no-ops. A missing
service is never a reason for a call to fail.

## 5. Android permission matrix

| permission | why | when it is requested |
| --- | --- | --- |
| `RECORD_AUDIO` | microphone for the call | runtime, before the first call |
| `MODIFY_AUDIO_SETTINGS` | audio routing / speaker | manifest, normal |
| `FOREGROUND_SERVICE` | run the service at all | manifest, normal |
| `FOREGROUND_SERVICE_MICROPHONE` | Android 14+ type while capturing | manifest, normal |
| `FOREGROUND_SERVICE_DATA_SYNC` | fallback type if mic type is refused | manifest, normal |
| `POST_NOTIFICATIONS` | Android 13+ visible notification | runtime, alongside notification onboarding |
| `WAKE_LOCK` | keep the CPU awake during the call | manifest, normal |

Android 14+ notes:

* `FOREGROUND_SERVICE_MICROPHONE` must be in the manifest or the start throws;
  the code catches that and retries with `dataSync`, then a plain foreground
  start, so a refused type degrades instead of killing the call;
* starting a mic-type service from the background is refused. The provider
  starts it while the call screen is in the foreground — the normal path. A
  start attempted from the background is caught and the notification appears
  the next time the app is foregrounded;
* Android 15 additionally restricts background starts for `dataSync`; the same
  catch applies.

## 6. Audio focus and routing

`InCallManager.start({ media: "audio" })` is called when the call becomes
active and `startProximitySensor` / `stopProximitySensor` follow the screen
state; `stopAudioRouting()` runs on every terminal path. This is what actually
takes audio focus from music/podcasts. The foreground service keeps the
*process* alive; audio focus is a separate contract, and both are needed.

## 7. What can still end a background call

No app can promise otherwise, and this implementation does not claim to:

* **OEM battery managers** (Xiaomi/MIUI, Huawei, Oppo/ColorOS, Vivo, Samsung's
  "sleeping apps", OnePlus) may freeze or kill a foreground service regardless
  of the API contract. Users can whitelist Whisper in the OEM's battery
  settings.
* **Force stop** from system settings, or a swipe-away on a launcher configured
  to force-stop, kills the process and the service with it. This is correct
  behaviour and cannot be worked around.
* **Permission revocation** of microphone or notifications while a call is live
  removes the type / the notification; the call degrades.
* **Data saver / extreme battery saver** can suspend network access.
* Process death ends the call: `START_NOT_STICKY` and the `intent == null`
  branch deliberately stop the service rather than resurrect a notification
  with no JS session behind it.

## 8. Device verification checklist (not yet run)

```bash
# build and install
npm run apk            # or: npx expo run:android
adb install -r <apk>

# while a call is live, press Home:
adb shell dumpsys activity services com.whisper.app | grep -i whispercall
adb shell dumpsys notification --noredact | grep -i whisper_active_call

# kill the UI task (service should survive while the call does):
adb shell am start -a android.intent.action.MAIN -c android.intent.category.HOME
adb shell dumpsys activity services com.whisper.app | grep -i whispercall

# notification buttons:
adb shell cmd notification post ...
# then tap Mute / End call and confirm both the native service and JS agree

# permissions on Android 14+:
adb shell dumpsys package com.whisper.app | grep -E "FOREGROUND_SERVICE|RECORD_AUDIO|POST_NOTIFICATIONS"
```

Also verify by hand: navigating across all tabs and into Settings keeps exactly
one pill; expanding the sheet and collapsing it leaves no invisible full-screen
touch blocker; ending the call removes the notification within a second.
