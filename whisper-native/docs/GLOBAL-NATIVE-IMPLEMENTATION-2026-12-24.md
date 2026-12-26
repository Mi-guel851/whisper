# Whisper Native — Global Native Implementation Report

**Date:** 2026-12-24 · **Branch:** `arena/e81917c5-whisper`
**Companion audit:** `docs/GLOBAL-NATIVE-UPGRADE-AUDIT-2026-12-24.md`

## Preserved by explicit request

- **Typing spark carets are fully intact.** The native caret bridges (`WhisperTypingCaret` on iOS, `WhisperCallService.measureTypingCaret` on Android), `lib/typingCaret.ts`, `lib/typingSparks.ts` and all three native-driver particles per burst in `components/TypingSparks.tsx` remain. Only a redundant per-keystroke `measureInWindow` bridge call was removed (B1).
- **The splash window is fully intact.** `lib/startup.ts` (`MIN_SPLASH_MS = 5_000`, `MAX_SPLASH_MS = 9_000`), `components/BootSplash.tsx`, the OS splash in `app.json` and the 5-second UI-thread choreography are untouched. A2 (readiness-driven handoff) was deliberately **not** implemented.

---

## Tier-by-tier status

| Tier | Item | Status | Change |
|---|---|---|---|
| **A1** | Global native blur/GPU material | **Not implemented — upstream API blocker** | The intended 30 fps cap on the persistent Android native tab-bar Dimezis blur is **not viable**: `@react-native-community/blur` 4.4.1 bundles Dimezis `BlurView` `version-2.0.4`, whose `BlurViewFacade` exposes only `setBlurEnabled`, `setBlurAutoUpdate`, `setFrameClearDrawable`, `setBlurRadius` and `setOverlayColor` — there is **no `setFrameRate()`**. Adding it to `scripts/patch-native-tabs.cjs` would fail the EAS Kotlin compile, so the original `setupWith(contentView).setBlurRadius(14f)` patch is retained unchanged. Full replacement of scene-sampling blur with `RenderEffect` is also deferred: `View.setRenderEffect` blurs a view's own node, not pixels behind it, so swapping it in would flatten the dock into a tinted plate and needs device visual QA. |
| **A2** | 5 s splash floor | **Not implemented — preserved by request** | No change to `lib/startup.ts`, `BootSplash.tsx` or `app.json` splash config. |
| **A3** | Android OS Predictive Back | **Not implemented — external dependency blocker** | Requires react-native-screens v5 / RN major upgrade; `plugins/withWhisperAndroid.js:143` documents that enabling `enableOnBackInvokedCallback` on the current v4 stack breaks `hardwareBackPress` (expo/expo#39092). Enabling it here would break back navigation. |
| **A4** | Press-origin measurement | **Not changed — guarded by existing tests** | `SpringPressable` already skips measurement on tab presses and disabled controls; `pressedOrigin` feeds both `MorphSheet` and `CoinBurst`, so narrowing it further risks popup geometry. |
| **B1** | Typing sparks, zero removed | **Implemented** | `components/TypingSparks.tsx` caches the full-window overlay's `measureInWindow` bounds once at mount and on layout, instead of issuing an async native bridge call on every 60 ms typing burst. Every spark, caret coordinate, animation and throttle is unchanged. |
| **B2** | Keyboard lift | **Implemented (safe portion)** — native keyboard-controller deferred | `components/KeyboardShift.tsx` applies the lift directly on input-focus switches (the keyboard is already up) instead of scheduling an extra `setTimeout(0)` per field switch. `useNativeDriver: true` and the keyboard-show settle timer are preserved. |
| **B3** | Root Paystack WebView provider | **Implemented** | `app/_layout.tsx` no longer mounts `PaystackProvider` around every screen. Nothing in the app calls `usePaystack` — checkout is hosted via `/api/paystack/initialize` + `Linking.openURL` — so the root Modal/WebView provider was dead weight. Also removes the duplicated root provider tree (`BackgroundPresencePrompt` is now consistently mounted whether or not a Paystack key is present). |
| **B4** | Dead blur-target plumbing | **Implemented** | Removed `<BlurTargetContext.Provider>` and its import from `app/_layout.tsx` (its value had zero consumers; `lib/safeBlur.tsx` ignores `blurTarget`/`blurTargetTag`). Both `BlurTargetView`s remain for `PopupBackdropHost` and existing contracts. |
| **B5** | Global always-mounted layers | **Implemented via B3/B4** | Root provider tree shrunk by one WebView SDK provider + one context provider; all safety/crash/call/auth gates remain mounted. |
| **B6** | OTA check on load | **Implemented** | `app.json`: `updates.checkAutomatically` `"ON_LOAD"` → `"MANUAL"`. `UpdateReadyPrompt` already calls `Updates.checkForUpdateAsync()` 3.5 s after first paint and on every resume, so startup no longer competes with a redundant CDN check. Comment in `components/UpdateReadyPrompt.tsx` updated. |
| **B7** | MMKV for startup theme | **Implemented** | `lib/ThemeProvider.tsx` now reads/writes the theme through `kvGetAsync`/`kvSetAsync`/`kvDeleteAsync` in `lib/storage.ts` (synchronous MMKV on devices, AsyncStorage fallback in Expo Go/tests), with a guarded one-way migration of a legacy AsyncStorage value into MMKV on the first native miss (`migrateLegacyTheme`), so installed users keep their theme choice across the upgrade. Updated the two source assertions in `tests/dark-first-auth-drift-and-nav.test.mjs`. |
| **B8** | Per-screen JS entrance | **Not changed — documented rescue** | `components/SpringScreen.tsx`'s 700 ms rescue timer protects against a documented cold-launch starvation bug where the page sat at opacity 0.01. Removing it risks a blank screen; native transitions already handle slide/fade. |
| **C1** | List virtualization | **Already tuned** | FlashList v2 auto-windowing in feed, inbox, notifications, friends, coin history, feed search, blocklist; transcript uses deliberately tuned inverted `FlatList` (`12 / 8 / 7 / 50`). No blind dependency or layout change without a device trace. |
| **C2** | Image pipeline | **Already native** | 19 files use `expo-image` with `recyclingKey`, downscaling and cache policies; the only remaining RN `Image` uses are static bundled PNGs (splash logo, ghost mark) and `NativeImage.resolveAssetSource` for stickers. |
| **C3** | SVG in recycled rows | **Deliberate design** | Badges and view-once marks use vector paths to match web geometry verbatim and are pinned by tests; converting to font glyphs would regress visual parity. |
| **C4** | Lottie / Skia | **Already optimal** | Native renderers, lazy-loaded, bounded playback budget. |
| **D** | Native services/integrations | **Already global and native** | FCM push recovery, native incoming-call Activity/service, sound channels, CallKeep/InCallManager/WebRTC, SQLCipher SQLite + MMKV + outbox, Glide photo prep, composer paste/caret, targeted share, App Links, `NativeTabs` + `enableFreeze(true)`. No changes needed. |
| **E1** | dev-client in release builds | **Not changed — SDK 57 constraint** | `withWhisperAndroid.js:773` keeps the dev-client family linked in every build on SDK 57; removing the plugin from `app.json` would break EAS development builds without removing the release overhead. |
| **E2** | Dead styling deps | **Implemented** | Removed `nativewind`, `react-native-css-interop`, `tailwindcss` from `whisper-native/package.json`; moved `react-native-web` and `react-dom` (used only by `tests/helpers/native-design-harness.cjs`) to `devDependencies`; deleted unused `global.css`, `tailwind.config.js`, `nativewind-env.d.ts` and dropped the `tsconfig.json` reference; regenerated `package-lock.json`. Clean `npm ci` goes from **901 → 859 packages**. |
| **E3** | Single-purpose heavy deps | **Kept** | Skia/Lottie are lazy/native; Paystack checkout is a hosted WebView SDK and needs a payment migration to replace. |

---

## Added: Snapchat-style swipe navigation between pages

Requested on 2026-12-24: make pages navigable by swiping, not just by tapping the dock.

- **Pushed pages:** already covered — iOS uses UIKit's native interactive edge pop (`PUSH_TRANSITION`), Android uses `components/SwipeBackScreen.tsx` (UI-thread edge pan + `router.back()` coalescing, overlay gate, reduced-motion respect).
- **Top-level tabs (new):** `lib/tabSwipe.ts` (pure policy) + `components/TabSwipeNavigator.tsx` (UI-thread RNGH/Reanimated layer), mounted by `app/_layout.tsx#screenWithAssistant` around the `(tabs)` route only. A swipe in the left/right edge corridor moves to the adjacent tab in `NATIVE_TABS` order (`Home → Discover → Inbox → Whispers → Profile`) through `openTab`, so there is always one native dock. Touch-down gating fails the pan outside the corridors, inside the bottom dock region, on Android's reserved OS back strip, under an open overlay (`swipeBackGate`), in reduced-motion mode, or on a non-tab route — preserving horizontal rails, vertical scrolling, sheets and native dock taps. A bounded UI-thread peek follows the finger; release past the distance/flick thresholds commits the native tab switch, with a 260 ms cooldown so one gesture cannot skip two tabs.
- **Tests:** `tests/tab-swipe-navigation.test.mjs` (8 tests) pins tab order, thresholds, corridor geometry, gate, cooldown and wiring.
- **Tradeoff:** a full-width Snapchat pan would race Whisper's horizontal ScrollViews (people rail, Discover rails, Inbox ring rail, chip rows), so the gesture is deliberately corridor-based; extending it to full width requires giving those rails explicit gesture ownership first.

## EAS compatibility and release classification

All changes stay inside Expo (`app.json`, `eas.json`, `plugins/*`, JS/TS). No bare ejection.

- **New EAS native build required** (manifest/config changes that older installed binaries do not have): B6 (`app.json` `checkAutomatically: "MANUAL"`), E2 (dependency graph change). Because `runtimeVersion.policy` is `appVersion` (`1.4.1`), bump the app version when shipping a new native binary so OTA cannot deliver this JS to an older APK.
- **OTA-compatible** against a binary with the matching runtime: B1, B2, B3, B4, B7, tab-swipe navigation (pure JS), `docs/GLASS-COVERAGE.md` regeneration.

---

## Validation executed

| Check | Result |
|---|---|
| `npm ci` (clean install incl. postinstall native patches) | Passed — 859 packages, baseline tab-bar patch verified in installed `TabsContainer.kt` (`setBlurRadius(14f)`) |
| `npm run typecheck` (`./node_modules/.bin/tsc --noEmit`) | Passed, 0 errors |
| `npm test` | **1,779 passed; 0 failed; 0 skipped** (1,771 baseline + 8 new tab-swipe tests; baseline had 1 stale-doc failure, now fixed by `npm run glass:coverage`) |
| `EXPO_NO_TELEMETRY=1 CI=1 EXPO_OFFLINE=1 npx expo export --platform android` | Passed — Hermes bundle ~12 MB |
| `npm run check:ota` | Passed — runtime `1.4.1`, channel `production` |
| `npm run native:check`, `test:push-jvm`, `test:sounds-jvm`, `measure:android` | Not run: no JDK / Android device in this sandbox (same limitation as prior audits) |

## Device verification before release

1. `node scripts/measure-android.mjs --label before --runs 5` on the current release APK, then `--label after --runs 5` on the new build and `--compare` — cold start, PSS, `gfxinfo framestats`, battery.
2. Scroll the feed and inbox with the native dock visible: confirm frosted-dock continuity and fling frame stability on a 4 GB device.
3. Type quickly in chat and search: confirm caret-relative typing sparks appear in the right place with no flicker or offset after rotation/keyboard changes.
4. Verify the 5-second branded splash handoff is unchanged on cold launch, and direct-chat launches still bypass the floor.
5. Verify theme preference survives force-close, sign-out and sign-in (MMKV → AsyncStorage migration).
6. Verify update prompt still announces a downloaded bundle after `checkAutomatically: "MANUAL"`.
