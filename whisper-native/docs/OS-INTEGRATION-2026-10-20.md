# Whisper Native — Android OS integration report (2026-10-20)

This is the Section 14 report for the "Whisper Native Android OS integration &
premium system-level experience" pass. It records what was verified in this
environment, what was changed, and what remains unverified because an Android
device/toolchain is not available here.

**Bottom line:** the repository now generates a native Android project with
`expo prebuild` from a clean tree (it did not before this pass), the app's system
bars follow the in-app theme, gallery picking no longer asks for a broad
library permission, chat drafts survive navigation, and the manifest no longer
declares permissions the app cannot use. Runtime Android behaviour (ringing,
lock-screen takeover, notification actions, audio routing) is implemented but
**not device-tested** — see the classification table.

---

## 1. Evidence collected in this environment

| Check | Command | Result |
| --- | --- | --- |
| TypeScript | `./node_modules/.bin/tsc --noEmit` | **0 errors** |
| Test suite | `npm test` (`node --experimental-strip-types --test tests/*.test.mjs`) | **711 tests, 711 pass, 0 fail** |
| Expo config | `npx expo config --type public --json` | resolves; package `com.whisper.app`, version `1.0.2` |
| Native generation | `npx expo prebuild --platform android --no-install --clean` | **succeeds** (twice, including an idempotent re-run) |
| Generated manifest | `android/app/src/main/AndroidManifest.xml` | inspected: permissions, service types, receivers, `tools:node="remove"` markers |
| Native patches | `node_modules/expo-notifications` after prebuild | ring-state, channel-sound, trigger and policy patches all present |
| Bundled sounds | `android/app/src/main/res/raw` | `whisper_chime.wav`, `ring_burst.wav`, `send_snap.wav` |

Environment limits: no JDK, Android SDK, Gradle, emulator or device. Therefore
**no APK was built and no runtime Android scenario was executed**. "Tested" below
means TypeScript + unit/source-contract tests + generated-project inspection,
not a device run.

---

## 2. What changed in this pass

### System UI

| File | Change |
| --- | --- |
| `lib/systemBarsCore.ts` (new) | Pure mapping from the app theme to SystemBar styles. `light` theme → dark nav buttons, `dark` theme → light buttons. |
| `lib/systemBars.ts` (new) | Applies the navigation-bar appearance through `expo-navigation-bar` 57 (`NavigationBar.setStyle`), Android-only, never throws. |
| `components/SystemBars.tsx` (new) | Single owner of both bars; follows `resolvedTheme`, re-applies on foreground, paints the window surface with `expo-system-ui` so the area behind the bars matches the theme. Replaces `ThemedStatusBar`. |
| `app/_layout.tsx` | Mounts `<SystemBars />`; hydrates the haptics preference at startup. |
| `app.json` | Adds the `expo-navigation-bar` config plugin (`enforceContrast: true`); removes the legacy `navigationBar: { visible: "leanBack" }`; removes over-broad permissions from `android.permissions`; sets `expo-media-library.granularPermissions: []`. |

### Permissions and privacy

- Gallery picking (`launchImageLibraryAsync`) no longer calls
  `requestMediaLibraryPermissionsAsync`: Android's system Photo Picker returns
  the chosen asset without a library grant. This removed the prompt and the
  "denied permission blocks a pick that would have worked" failure from
  `conversation.tsx`, `creator.tsx`, `SendWhisperCard.tsx`,
  `MyStickersPanel.tsx` and `lib/uploads.ts`. Camera capture still asks for
  `CAMERA`.
- Saving a received photo now uses the write-only media-library request in the
  conversation screen too, matching the other two save flows.
- `plugins/withWhisperAndroid.js`:
  - drops `SYSTEM_ALERT_WINDOW`, `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`,
    `READ_MEDIA_AUDIO` and `READ_MEDIA_VISUAL_USER_SELECTED` with
    `tools:node="remove"` (removes library-declared copies too);
  - caps legacy `READ_/WRITE_EXTERNAL_STORAGE` at API 32 and `BLUETOOTH` at
    API 30;
  - no longer declares `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (the app opens
    settings pages, it never requests the exemption dialog).
- `lib/calls/callPermissions.ts` (new): requests `BLUETOOTH_CONNECT` on Android
  12+ at call setup, so `react-native-incall-manager` can use a headset. A
  refusal is ignored — the call continues on the built-in route.
- `app.json`: `expo-audio` now runs with `enableBackgroundPlayback: false` and
  `enableBackgroundRecording: false`. The app only plays short foreground
  sounds (previews, ringback); the only foreground service Whisper needs is the
  live-call service. This removes `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and
  `expo.modules.audio.service.AudioControlsService` from the merged manifest.

### Notifications and settings

- `lib/push.ts`: channel creation is stamped once per install/app version
  (`whisper:notification-channels-ready`, schema 2) instead of re-asserting
  ~23 channels on every launch. Imported-sound channels are still restored each
  launch because the file and version are device-local.
- `lib/backgroundPresence.ts`: `APP_NOTIFICATION_SETTINGS` now carries
  `EXTRA_APP_PACKAGE` and optionally `EXTRA_CHANNEL_ID`; returns whether a
  settings surface opened. The battery button now uses `Linking.openSettings()`
  first (the only RN call that carries this app's package) instead of
  `sendIntent(APPLICATION_DETAILS_SETTINGS)`, which opened the all-apps list.
- `app/settings.tsx`: "Open Android notification settings" deep-links to
  Whisper's own notification page; "Review call alert permissions" opens the
  incoming-call channel (`whisper_incoming_calls_v1`).
- `lib/messageNotificationActions.ts`: the Mute action now also dismisses the
  notification it acted on, so a muted chat does not keep occupying the shade.
- `lib/haptics.ts`: the Haptics switch is persisted
  (`whisper:haptics-enabled`) — it used to reset to on at every cold start.

### Messaging UX

- `lib/chatDraftCore.ts` + `lib/chatDraft.ts` (new): per-account,
  per-conversation DM drafts, bounded by the `direct_messages` 5,000-character
  constraint, whitespace-only input discarded.
- `app/conversation.tsx`: restores a draft only while the composer is still
  empty, saves with a 400 ms debounce, flushes on unmount (Back, call, tab
  switch), and lets `setDraft("")` delete the stored draft after sending.

### Build blockers fixed (found by actually running prebuild)

1. **Plugin mod order**: Expo runs config-plugin mods in reverse registration
   order, so `withWhisperIncomingCall` asserted against a tree
   `withWhisperNotifications` had not patched yet and every prebuild failed.
   The incoming-call plugin now applies the (idempotent) companion patches
   itself when they are absent.
2. **Kotlin language detection**: `withWhisperCallService` compared
   `modResults.language` to `"kotlin"`, but Expo reports `"kt"`; every prebuild
   failed at MainApplication. Both spellings are now accepted.
3. `withWhisperAndroid` was moved to the top of the plugin list so its
   manifest-cleanup mod runs last (and therefore sees permissions added by
   later plugins).

---

## 3. Per-feature classification

Legend: **IT** = Implemented and Tested (automated tests + typecheck + static
contract), **INT** = Implemented but Not Fully Tested (no device run), **PI** =
Partially Implemented, **B** = Blocked in this environment.

| Area | Classification | Notes / evidence |
| --- | --- | --- |
| Hybrid RN + Kotlin/Expo config-plugin architecture | INT | Four config plugins generate the call service/module/receiver and patch expo-notifications; prebuild now succeeds and writes all patches. Kotlin has never been compiled here. |
| Edge-to-edge layout, cutouts, gesture/3-button insets | INT | `edgeToEdgeEnabled=true` in generated `gradle.properties`; all 28 `Screen` sites already inset through safe-area-context; no device visual check. |
| System bar appearance follows app theme | IT | Pure mapping unit-tested (light→dark buttons, dark→light); native call is a guarded `NavigationBar.setStyle`. Device appearance unverified (INT for the visual result). |
| Window surface behind bars / launch surface | INT | `expo-system-ui` sets the root background to the active palette; no device check of the light theme. |
| Haptics + persisted preference | IT | Preference read/write unit-tested by source assertions; intent mapping unchanged. |
| Keyboard, focus, clipboard, share | IT | Pre-existing; no changes except draft persistence; source in `KeyboardShift`, `expo-clipboard`, share cards. |
| Android Back: screens, modals, incoming call, sheets | IT | Root double-press handler, call modal `onRequestClose`, sheet `onRequestClose`; drafts now flush on Back. |
| Glass/blur with fallbacks | IT | Existing `lib/blur`, `BLUR_METHOD`, glass coverage test passes (71 routes). |
| Notification preview modes (Full/Sender/Hidden) | INT | Server + native policy patch verified statically; lock-screen text cannot be device-verified. |
| Dedicated channels (messages/calls/friend requests/feed/coins/…) | IT | Channel ids and descriptions asserted by tests; generated manifest/res raw verified. |
| User sounds, silent, vibration | INT | Built-in sounds are in `res/raw`; custom imported sounds rely on a patched `file://` channel URI and are unverified on a device. |
| MessagingStyle grouping, unread number, conversation shortcuts | INT | Kotlin patch verified textually; not compiled/run. |
| Reply / Mute / View actions, inline reply | INT | JS routing + authorization tested; native action UI unverified. Mute now also dismisses. |
| Deep links from notifications | IT | Existing router tests; ids validated before navigation. |
| Dismiss on read / mute | IT | Conversation entry dismisses by conversation id; Mute action dismisses explicitly (new assertion). |
| Push token registration, refresh, revocation, logout cleanup | IT | Existing tests cover rotation, release on sign-out, stored-token revocation. |
| Dedupe, retry, stale events | IT | Existing call/notification tests. |
| Notification security (hidden previews, authorized replies, no secrets) | INT | Native policy + payload contract verified statically; runtime leak test requires a device. |
| Incoming call push, high priority, full-screen intent | INT | Patched builder sets category/full-screen intent/insistent ring; FSI permission can be revoked on Android 14. |
| Ringtone: user preference / phone default, never the message sound | INT | Ringing pushes are routed to `whisper_incoming_calls_v1`, whose sound is `Settings.System.DEFAULT_RINGTONE_URI` via patch. |
| Answer / Decline, full state machine, no fake connected | INT | States and outcomes (`completed/failed/missed/canceled`) inspected; `markConnected` is the only path to `in_call`. No device call executed. |
| Foreground/background/locked/process-dead behaviour | PI | Foreground service + pending-ring stash + FSI path exist; terminated-state and OEM behaviour unverified. |
| Duplicate-call prevention | IT | Server `start_call_log` busy verdict + local `answering`/`incoming` guards, covered by tests. |
| Audio focus, speaker, Bluetooth cleanup | PI | InCallManager start/stop and speaker toggles exist; `BLUETOOTH_CONNECT` now requested; no device audio test. |
| Minimal foreground services, task removal | INT | `WhisperCallService` `microphone|dataSync`, `stopWithTask=false`, channel `whisper_active_call`, Mute/End; not device-tested. |
| No polling / JS after termination | IT | Realtime/push architecture unchanged; no polling added. | 
| Photo Picker, camera, SAF, mic permissions | IT | Picker permission prompts removed; camera/mic still prompted; manifest cleaned. |
| Photo/voice lifecycle, clipboard/share/file-open | IT | Pre-existing upload/save/share paths; three save flows use write-only permissions. |
| Upload progress, cancel, retry (Supabase preserved) | IT | `lib/uploads.ts` exposes progress/AbortSignal; outbox retry unchanged. |
| Cold start, jank, bridge calls, leaks, rerenders | PI | Added channel-creation guard (once per install/version) and debounced drafts; no profiling possible without a device. |
| Least-privilege security | IT | Manifest assertions + generated manifest inspection; broad media/overlay permissions removed. |
| Build/release readiness, EAS/signing/package preserved | INT | Prebuild succeeds; package id, signing and EAS config untouched; no release build executed. |
| OTA policy | IT | Documented below: native changes require a new binary; OTA remains JS/assets only. |

---

## 4. QA matrix — what was actually run

Every row below is **not executed** in this environment; the "covered by" column
says what static/automated evidence exists.

| Scenario | Status | Covered by |
| --- | --- | --- |
| Foreground: send/receive, notification suppressed for open chat | Not run (device) | existing tests `notification-flow`, `premium-personalization` |
| Background: message notification, reply, mute, view | Not run | action routing tests + source |
| Locked: message previews per mode, call ring | Not run | native policy patch, channel contract tests |
| Process terminated: call FSI, message tap, notification actions | Not run | pending-ring stash + trigger patch tests |
| Network loss: outbox retry, upload failure | Not run | outbox/upload tests |
| Permission grant / deny: notifications, mic, camera, Bluetooth, media save | Not run | permission unit assertions + prebuild manifest |
| Logout / login / account switch: token revocation, badge/tray cleanup | Not run | `deviceSession`, session tests |
| Duplicate call / duplicate notification | Not run | call-log busy + dedupe tests |
| Call outcomes: answered, declined, cancelled, missed, failed | Not run | state machine source + call tests |
| Light / dark theme, 3-button / gesture navigation | Not run | system-bar mapping tests; no screenshot |
| Low-end device / cold start | Not run | no profiler/device |

---

## 5. Build and release notes

- **New native dependency:** `expo-navigation-bar@~57.0.3` (pinned to the SDK 57
  line; latest 58.x is not compatible with this SDK). Adding a native module
  **cannot be delivered by OTA** — it needs a new binary built by EAS. The
  platform-specific binary for an older build will not contain the module and
  `SystemBars` degrades to a no-op there.
- `expo-system-ui@57.0.4` was already a dependency; it is now actually used.
- `versionCode` remains **5** and `versionName` **1.0.2**; package id
  `com.whisper.app`, EAS project id, signing and profiles are unchanged. Bump
  `versionCode` in the release process when shipping the binary that contains
  the new native module.
- `npx expo prebuild --platform android --no-install --clean` now succeeds on a
  clean checkout. It previously failed for two independent reasons documented
  above.
- Local `.env` is absent in this workspace, so `expo config` warns that
  `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` and
  `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` are missing. EAS must provide them at build
  time (plaintext/sensitive, not secret).
- Do not commit `android/`; prebuild regenerates it.

---

## 6. Known limitations and follow-ups (honest list)

1. **No device run.** None of the runtime rows in section 4 were executed.
   Kotlin sources were never compiled. The first EAS build should be treated as
   the first compile of the generated service, receiver and notification
   patches.
2. **Custom imported notification sounds** depend on Android accepting an
   app-private `file://` URI as a channel sound. This is implemented through the
   channel-manager patch but unverified on hardware; if a device refuses it, the
   channel should fall back to the category default (the version-0 path already
   does).
3. **Full-screen intent on Android 14+** can be denied per app by the user or
   OEM; the app exposes `canUseFullScreenIntent`/settings from the notification
   sounds screen, but a locked device may still show a heads-up call instead of
   a full-screen ring.
4. **OEM battery managers** can delay or drop background pushes; the one-time
   background-presence prompt and Settings buttons help but cannot guarantee it.
5. **Bluetooth calling** now asks for `BLUETOOTH_CONNECT` at call setup; the
   first call therefore shows the "Nearby devices" prompt. Denial keeps calls on
   the built-in route.
6. **Chat drafts** are device-local and unencrypted, in AsyncStorage, like the
   rest of the offline cache; they are not synced and never uploaded.

---

## 7. Files changed

```
app.json
app/_layout.tsx
app/conversation.tsx
app/creator.tsx
app/settings.tsx
components/SystemBars.tsx                 (new)
components/SendWhisperCard.tsx
components/chat/MyStickersPanel.tsx
lib/backgroundPresence.ts
lib/calls/callPermissions.ts              (new)
lib/calls/callSession.ts
lib/chatDraft.ts                          (new)
lib/chatDraftCore.ts                      (new)
lib/haptics.ts
lib/messageNotificationActions.ts
lib/systemBars.ts                         (new)
lib/systemBarsCore.ts                     (new)
lib/uploads.ts
lib/push.ts
plugins/withWhisperAndroid.js
plugins/withWhisperCallService.js
plugins/withWhisperIncomingCall.js
docs/GLASS-COVERAGE.md                    (regenerated)
tests/notification-flow.test.mjs          (updated deep-link assertion)
tests/system-integration.test.mjs         (new, 13 tests)
package.json / package-lock.json          (expo-navigation-bar ~57.0.3)
```
