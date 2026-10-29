# Incoming calls & notification sounds — implementation and test record

> **2026-10-29 update:** The caller loop, cancellation races, v2 Android
> channel creation and pre-Android 8 ringtone path have changed since the
> original record below. See [NATIVE-REPAIRS-2026-10.md](NATIVE-REPAIRS-2026-10.md)
> for the current checks, required rebuild and device-test limitations. The
> device behavior described below is a design target, not a newly verified result.

Date: 2026-10-20. Scope: `whisper-native/` (the web app, `supabase/migrations/`
and the Edge Functions are unchanged — see §7 for why that was the right call).

This document is the honest record the task asked for: what was implemented,
what was **actually executed**, and what remains a **device** question. There is
no Android SDK, no emulator and no physical phone in this environment, so every
"verified" claim below is either an automated test or a source assertion. No
device behaviour is claimed.

---

## 1. The design in one paragraph

An incoming Whisper call is announced by an **Android notification on its own
channel** (`whisper_incoming_calls_v2`) whose sound is
`Settings.System.DEFAULT_RINGTONE_URI` — the phone's **actual default ringtone**,
resolved on the device every time the channel is created or refreshed. The
notification is `CATEGORY_CALL`, `IMPORTANCE_HIGH`, ongoing, bounded to the
60-second ring window, carries a **full-screen intent**, and exposes **Answer**
and **Decline** actions. Because Android owns the channel's sound, the ring
stops exactly when the notification goes away — which the app does on every
terminal path. Nothing in Whisper plays a bundled ringtone any more: the only
remaining bundled call tone is the **caller's ringback**.

## 2. What changed, and why

| File | Change | Root cause |
| --- | --- | --- |
| `lib/calls/incomingCallChannelCore.ts` (new) | Channel id, `default_ringtone` sentinel, ringing-push predicate, notification identifier, terminal states | No single source of truth for "which channel does a call ring on" |
| `lib/calls/incomingCallChannel.ts` (new) | `ensureIncomingCallChannel()`, `dismissIncomingCallNotification()` | The channel was the user's ordinary "Calls" sound channel, and nothing dismissed the ringing row when a call ended |
| `plugins/withWhisperIncomingCall.js` (new) | `WhisperIncomingCall.kt` + the trigger patch | A ringing call must be routed to the ringtone channel regardless of the user's notification-sound choice |
| `plugins/withWhisperNotifications.js` | Builder patch v2 (ongoing, no auto-cancel, 60 s timeout, `PRIORITY_MAX`, `FLAG_INSISTENT`); channel-manager patch v2 (the sentinel → system ringtone) | The call row behaved like an alert, not a ringing phone; the channel manager could not express "the phone's ringtone" |
| `plugins/withWhisperCallService.js` | `canUseFullScreenIntent()`, `openFullScreenIntentSettings()` | Android 14 restricts full-screen intents; the app must ask instead of assuming |
| `lib/calls/callSession.ts` | Incoming ring no longer calls `startRingTone()`; dismisses the notification on accept / decline / teardown / expiry | The bundled tone replaced the phone's ringtone and doubled it whenever the notification also rang |
| `lib/calls/ringTone.ts` | Documented as outgoing-only (caller ringback) | Same |
| `lib/calls/callForeground.ts` | Full-screen-intent capability + settings link | Same as the plugin row |
| `components/calls/CallSessionProvider.tsx` | Re-asserts the channel on launch and on every resume | The phone's ringtone can change while the app is backgrounded |
| `components/calls/InCallSheet.tsx` | "Accept" → "Answer" (label and accessibility label) | One decision must read the same in the shade and in the app |
| `lib/notificationSoundsCore.ts` | "Calls" category → **"Missed calls"**, with copy saying a ringing call always uses the phone's ringtone | The category no longer controls ringing calls, and saying otherwise would be false |
| `lib/push.ts` | Calls channel description updated | Same |
| `app/notification-sounds.tsx` | Incoming-call explainer card; "Full-screen calls are off" warning + settings shortcut when Android says so | Users had no way to learn why a call did not take over the screen |
| `tests/incoming-call.test.mjs` (new) | 16 assertions over the contract, the patches and the wiring | — |

## 3. The lifecycle

`callSession` remains the single authority. `incoming → connecting → in_call`,
with `declined`, `canceled`, `missed`, `failed` and `idle` as terminal states.

* **Idempotent Answer**: `accept()` returns immediately unless the status is
  `incoming`, and a second call while `answering` is true is ignored, so two
  taps (or a tap plus a notification action) cannot build two peer connections.
* **Idempotent Decline**: `decline()` returns unless `incoming`; a second press
  sends nothing.
* **One row per call**: the notification identifier is the **call id** (the
  push's `tag`), so a duplicate delivery *replaces* the row instead of stacking
  a second one, and a dismiss by call id cannot take down a message alert for
  the same conversation.
* **Termination** removes the notification (which stops the ringtone) and
  releases media: answered, declined, caller-cancelled (the `action=cancel`
  control packet, plus the engine's `cancelRing`), the 60 s ring window
  (`setTimeoutAfter` natively **and** the engine's own expiry timer), and any
  failure path.
* **The 7-day rule is untouched.** Answering is a server transition:
  `reportOutcome("answered")` → `end_call_log`, which re-checks friendship,
  blocks, busy state and the call gate (`202610180002`). A notification button
  cannot grant a call the database refuses; the engine reports the failure.

## 4. Device states

| State | What happens |
| --- | --- |
| Whisper open | The in-app ring screen (`InCallSheet`) shows immediately from the realtime row or the foreground push: avatar, permitted display name, "Voice Call", separate **Decline** and **Answer** buttons. The same push also posts the call notification; Android plays the channel's ringtone once (one ringer, not two). |
| Background / another app | The call notification is posted by expo-notifications on the ringing channel: heads-up, Answer/Decline, insistent ringtone, `CATEGORY_CALL`. |
| Locked / screen off | The same notification requests a full-screen intent, which Android honours when the app holds `USE_FULL_SCREEN_INTENT` (automatic for calling/alarm apps on 14+, otherwise a user grant). The lock screen shows the caller's **permitted display name only** — no message content, ever. |
| Killed process | The push is still delivered by FCM to expo's service and the notification is built natively; the channel, the ringtone and the timeout need no JavaScript. Tapping Answer/Decline cold-starts the app, which replays the intent (`pendingRing`). |
| App resumed | The channel is re-asserted so a ringtone changed in Settings is picked up; `checkHealth()` runs and never hangs up. |

## 5. Required test matrix — status

Legend: **AUTO** = executed by `node --test`; **SRC** = verified by reading the
installed module source / config; **DEVICE** = requires hardware (not available).

| # | Scenario | Status | Evidence / reason |
| --- | --- | --- | --- |
| 1 | App foreground: incoming UI and ringtone | SRC + AUTO | In-app surface asserted (`tests/incoming-call.test.mjs`); the ringtone is the channel's sound, asserted in the builder + channel patches. **Not device-tested.** |
| 2 | App background: notification and ringtone | SRC | Notification is built natively by expo from the data push; channel + `FLAG_INSISTENT` asserted. **Not device-tested.** |
| 3 | Device locked: full-screen behaviour | SRC | `setFullScreenIntent` patch + `USE_FULL_SCREEN_INTENT` in `app.json` + capability check. Whether Android *grants* it is a device question. |
| 4 | Screen off: notification and ringtone | SRC | Same path as §2/§3. **Not device-tested.** |
| 5 | Answer and Decline | AUTO | Idempotency guards asserted in `callSession`; the notification actions route through the same two methods. |
| 6 | Caller cancellation and missed timeout | AUTO + SRC | Cancel packet dismisses by tag (existing patch); 60 s `setTimeoutAfter` and the engine's expiry timer are asserted. |
| 7 | Duplicate invitation delivery | AUTO | Same call id → the engine keeps one ring; same tag → one notification row. |
| 8 | Ringtone stops on every terminal state | AUTO | `dismissRingingNotification()` runs on accept, decline and every teardown; Android stops a channel's sound when the row is gone. |
| 9 | Default phone ringtone used | AUTO + SRC | The channel manager resolves `default_ringtone` to `Settings.System.DEFAULT_RINGTONE_URI`; no bundled file exists in the path. **Whether a given ROM returns a URI is a device question.** |
| 10 | Different user-selected sounds per ordinary category | AUTO | Existing `*_<sound>_v2` channels (message / friend request / feed / missed calls), unchanged and re-asserted; choice syncs to the server per category. |
| 11 | Sound preferences survive restart | AUTO | `AsyncStorage` state + `restoreCustomChannelsOnLaunch()` (pre-existing, covered by `tests/notification-sounds.test.mjs`). |
| 12 | Channel settings and permission denial | SRC | Channels are never deleted/recreated; the app *asks* for `bypassDnd` only when policy access exists; the screen shows "Notifications are off" when permission is denied. |
| 13 | Do Not Disturb, silent mode, volume | SRC | The channel's `AudioAttributes` are `NOTIFICATION_RINGTONE` + `SONIFICATION`, so the ring follows the ring stream and system policy; DND is only bypassed if the user allowed it. **Not device-tested.** |
| 14 | Android versions / FSI restrictions | SRC | Below API 26 the channel is skipped (pre-channel notification behaviour); API 34+ FSI is queried via `NotificationManager.canUseFullScreenIntent()` and the screen offers the system switch. |

No device, Android version, build or granted-permission record can be produced
here: `ANDROID_HOME` is empty, and `java`, `adb`, `gradle` and any emulator are
absent, so `npm run apk` cannot run. The Kotlin added by this change has **never
been compiled**.

## 6. What the app tells the user, and what it cannot promise

* It never claims a full-screen call when Android will not show one; the
  sounds screen says *"Android will show the incoming call as a notification
  with Answer and Decline"* and links to the system switch.
* Silence is respected. Do Not Disturb bypass is requested only on this
  channel, and only when the OS says the app may.
* Notification permission denial means no notification and therefore no
  ringtone; the existing "Notifications are off" card explains that the choices
  are kept.
* OEM battery managers and force-stop can still kill the process; the call
  notification's own timeout is what prevents a permanently ringing row.
* Whisper's call engine is **audio only**; the UI says "Voice Call" and the
  notification says "Incoming call". There is no video path to label.

## 7. Why no backend change

The ringing-call decision is made from data the server already sends:
`type: "call"`, `tag: <call_id>` and `categoryId: "whisper-call"`. The channel
was previously derived from the user's sound preference; the native routing
patch overrides it for ringing calls only. Missed calls keep their own route
(`missed_call` → the calls channel with the user's chosen sound), so a custom
notification sound still works exactly where it should and can never replace a
ringtone.

Changing the server would have broken the Capacitor Android client, which
creates and consumes the same channel ids. Keeping the change in the native app
is both smaller and safer.

## 8. Checks actually run

```
npx tsc --noEmit                         → 0 errors
node --experimental-strip-types --test tests/incoming-call.test.mjs  → 16/16
npm test                                 → 612 pass / 5 fail (all pre-existing coin-store visual tests)
npx expo config --type public            → resolves, plugin list includes withWhisperIncomingCall
```
