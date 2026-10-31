# Native reliability and image-loading handoff — 2026-10-29

## Evidence and limits

The supplied screenshots show the Profile recovery screen and an empty Home, but do not contain a stack trace or identify the exact binary and backend state. The issues below were found by code inspection and exercised with automated tests; they are **plausible contributors, not a confirmed diagnosis of either screenshot**. No Android/iOS device, emulator, release binary or touch-latency measurement was available. Zero errors and a sub-millisecond end-to-end navigation response cannot be guaranteed.

## Changes

- **Profile:** validate incoming/cached rows; keep account-scoped header and posts independent; retain good cached content; bound initial/pull-refresh loading; show inline retry for genuine failures; reject stale account/request responses; catch optional block, pins and related lookups; and mount sheets on demand without discarding their close animations. A timed-out posts request may still finish and update the current profile.
- **Home and feed:** remove the screen-wide opacity-zero entrance that could leave a whole screen invisible if an animation stalls; keep useful cached content while loading, validate rows, protect account/query scopes, avoid serial schema probes for transport failures, bound empty-state loading, and offer inline retries. The Home people rail is scoped to the viewer, tolerates failed optional lookups, and avoids re-fetching on every rapid focus.
- **Dock and press feedback:** rapid different-tab taps are dispatched so the last intent can win, while duplicate pending taps are coalesced. Optional haptic calls catch both synchronous failures and rejected promises. These are code-level changes, not a measured device-latency result.
- **Images:** fetchable avatars, content photos, announcements, compose previews, sticker thumbnails, call images, and the visible share preview use a shared gate. The native image must report it is displayable and a short initial skeleton pulse must actually finish before pixels are revealed; reduced-motion users skip the animation but still wait for the native image. Slow images keep a shared, demand-driven pulse; failures show an unobtrusive fallback. Recycled cells and callbacks are generation-guarded. Protected/view-once media retains its existing access gate and memory-only policy.
- **Photo/sticker capture:** the photo editor masks the canvas while its source and pulse complete and disables capture/edit actions until ready. Its loading layer is a sibling of the view-shot target, so it cannot be exported. The sticker maker does not enable save until its placeholder is gone. The separate off-screen share/export canvas remains free of skeletons. These paths require real-device crop, filter, capture and memory testing.
- **Bundled artwork:** static branding, welcome/splash artwork, decorative backgrounds, bundled sticker art and export watermarks are not routed through the fetchable-image gate; they are locally available and preserving the established startup, visual and export behavior takes precedence over adding loading delays to them. Thus this is not a claim that every bitmap in the app is preceded by a skeleton.
- **Assets:** removed one unreferenced 1×1 transparent `splash-clear.png` (68 bytes); the configured splash is `splash-logo.png`. Native assets now total roughly 2.2 MB, including the deliberate 480 KB finite ringback WAV. There is no evidence that this asset set caused the stutter, so referenced artwork was retained.
- **Calls:** a 30-second unanswered outgoing deadline, explicit caller-tone pause before release, finite ringback, deadline checks, notification-action verification and stale-row/account race guards have been added. Android requests a bounded incoming notification and system ringtone; iOS still uses ordinary APNs rather than CallKit/PushKit. The web caller remains at 45 seconds, the web incoming window and backend sweep at 60 seconds. See `INCOMING-CALLS.md` for limitations and the required two-device matrix.

## Verification

Run from `whisper-native/`:

- `npm run typecheck`: passed.
- `npm run glass:coverage` and `git diff --check`: passed.
- `npm test`: **1022/1022** native tests passed.
- Behavioral React-render and session tests cover cache races/offline recovery, rapid dock presses, Profile loading and account changes, Home people-rail focus/account changes, image display/pulse/error/recycling, photo-editor capture gating, call deadlines, terminal paths and notification-action races. These simulate native modules and are **not device tests**.
- Offline Android/iOS prebuild and fresh Android/iOS Metro exports succeeded. They are not compiled binaries; local public backend/payment values were absent. Native autolinking resolution for Android and Apple excludes `expo-observe` and `expo-app-metrics` and includes `expo-image`.
- Root `npm test` stops at an obsolete OTA-command assertion. Of the 19 commands normally following it, 18 passed and the root feed/popup test also has an obsolete `resizeMode` assertion (the native image uses equivalent `contentFit`). Temporary diagnostic copies updated only those assertions and passed their remaining checks; the actual root tests were not changed. Root `npm run test:sql` now runs the whole SQL suite to completion: the baseline check referenced the migration version slot `202610180001` for `notification_dispatch_idempotency`, but that slot is owned by `202610180001_free_tier_is_one_hundred_messages.sql`; the idempotency migration is `202610180003_notification_dispatch_idempotency.sql`.
- `npm audit --json` in native reports **24 vulnerabilities: 10 low, 8 moderate, 6 high, 0 critical**. No automatic fix or SDK downgrade was applied; assess the affected paths and dependency updates before release.

Before release, install an authorized production build and check on real hardware: Home/Profile repeatedly under fast taps, offline/slow network and account switching; image loading and reduced motion; photo pick/crop/rotate/filter/send/save (including large camera photos); sticker and share captures; and outgoing/incoming ringback and configured ringtone. Capture sanitized native crash logs if either screenshot recurs. Measure tap-to-feedback and frame times on representative devices rather than inferring them from unit tests.

## Observe and release status

Official Expo Observe remains **staged and hard-locked off**. The unmodified SDK's current automatic route/error/native crash behavior cannot yet satisfy the requested privacy guarantees, so both native Observe modules remain excluded from autolinking. No telemetry, TTR/TTI dashboard data, source-map upload, OTA or production build has been produced. See `EAS-OBSERVE.md` for activation blockers and privacy requirements.

The user selected **both Android and iOS** and the existing `production` EAS profile; explicit authorization is still required before either build. The sandbox's EAS CLI was not logged in when checked, so remote project access and production environment values must also be verified through the normal Arena/Expo connection rather than by sharing credentials.
