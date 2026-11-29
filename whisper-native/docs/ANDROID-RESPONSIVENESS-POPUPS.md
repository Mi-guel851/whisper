# Android responsiveness and popup inputs

## Scope

The reported device is an Infinix Hot 70 with 4 GB physical RAM running Whisper 1.3.7. No physical device or crash trace was available in this environment. A faster Pixel can hide rendering costs; the work below removes specific costs and lifecycle races, rather than assuming a manufacturer-specific defect.

- Ordinary Android cards no longer create native background-blur captures. Their existing fills, gradients and children remain. Explicit dock/popup chrome retains supported live blur; pre-Android-12 surfaces avoid the RenderScript fallback. The underlying content never remounts when decorative blur is suspended.
- `PopupTextInput` uses Gorhom's registered input inside a bottom sheet and an ordinary native input elsewhere. All native JSX inputs and the shared Glow/Spark inputs use it. Autofocus is scheduled only after the sheet has reported a presented index, and pending focus is cancelled on exit.
- Android sheets use `fillParent`/`adjustResize`; iOS retains `interactive`. Existing snap, close, retained-exit and navigation behavior is preserved.
- Inactive `KeyboardShift` instances register no keyboard/focus listeners. Closing or unmounting cancels pending measurements and animations; stale measurements cannot lift a later popup. Absolute keyboard coordinates avoid subtracting keyboard height twice from an already resized window.
- The web Language & region dialog has one heading, scoped responsive spacing, themed fields, bounded reading-language scrolling, accessible focus states and a sticky save area. Preference persistence and country/payment rules are unchanged.

No authentication, database, payment, entitlement, notification or navigation logic was changed. No dependencies or native configuration were added.

## Validation

Run from `whisper-native/`:

```sh
npm test
npx tsc --noEmit
EXPO_NO_TELEMETRY=1 npx expo export --platform android --max-workers 2 --output-dir /tmp/whisper-popup-export
node scripts/glass-coverage.mjs --check
```

Run from the repository root:

```sh
npx tsc --noEmit
NEXT_TELEMETRY_DISABLED=1 npx next build --webpack
```

Executed in this workspace: the full native suite passed **1,504 tests, zero failed/skipped**; native and web TypeScript checks passed; Android Metro export and Hermes compilation passed; the glass coverage check passed; changed web TSX lint passed. All eight selected web regression tests and all eight isolated light/dark viewport cases passed. The web production build passed with Webpack after moving its generated cache to temporary storage; default Turbopack cannot resolve this workspace’s external node_modules symlink. No build configuration was changed. The export is structural validation, not an APK/device test.

New behavioral regression tests cover deferred/cancelled sheet autofocus, inactive keyboard listeners and stale measurements, plus the Android blur budget and stable child identity. Existing sheet dismissal, theme, locale saving and foreground-surface tests remain in the suite.

An isolated Chromium fixture renders the actual LanguageRegionSettings markup and CSS at 320×640, 390×720, 585×1024 and 1024×768 in both themes. It checks horizontal containment and that the save button remains inside the dialog. This is not an authenticated end-to-end browser test.

## Device release gate

Check the new release APK on both the 4 GB Infinix and Pixel: repeated tab switches, long inbox/feed scrolling, username editing with keyboard show/hide, sheet reopen/cancel, background/resume and prolonged use during media playback. Capture frame timing, memory and logcat on the phone. No measured phone FPS, memory reduction or crash-free guarantee is claimed by host tests.

These changes alone use existing modules and are JS compatible. The parent offline-first work still requires the documented 1.4.0 APK/runtime; an installed 1.3.7 APK cannot receive that native module/configuration upgrade through OTA. Structural exports without production environment values must never be released. No APK or production OTA was published here.
