# Crash & Dependency Audit — 2026-10-07

## Current branch status — SDK 57

The SDK 56 checkpoint is `b8e5548`. The branch now uses Expo **57.0.27**,
React **19.2.3**, RN **0.86.3**, Router **57.0.25**, Reanimated **4.5.1**,
Worklets **0.10.1**, Expo Blur **57.0.3**, and Glass Effect **57.0.4**.
Direct Expo modules were aligned with Expo 57.0.27's bundled compatibility map.
See `SDK57-MIGRATION-MAP.md` for the baseline and dependency risks.

Final SDK 57 checks after a clean install:

- `npm ci`: passed, including the background-remover AGP patch.
- TypeScript: passed; tests: **206/206 passed**.
- `npm ls --depth=0`: passed; offline Expo dependency check: up to date
  (offline metadata validation is explicitly limited).
- Clean Android prebuild: passed; generated New Architecture and edge-to-edge
  enabled, min API 24, compile/target API 36, Build Tools 36.0.0. RN catalog
  uses AGP 8.12.0, Kotlin 2.1.20, NDK 27.1.12297006.
- Android Metro export: passed, **2,344 modules**, ~5.8 MB Hermes bytecode and
  source map. This is not a native binary build.
- `git diff --check`: passed. No standalone lint script is configured.
- npm audit: **49 advisories** (16 moderate, 33 high); no forced fixes applied.

Selective glass work adds `GlassSurface`, `GlassContainer`, and `GlassPill`.
The dock and auth panel opt into native Liquid Glass only when both iOS API
availability checks pass; other supported platforms use the existing targeted
Expo Blur fallback. Repeated general cards/rows and secondary controls use
static tinted material. Auth fields have a separate no-blur control policy to
avoid nested blur passes. Reduce Transparency uses an opaque surface, and
availability/query failures are logged rather than hidden.

**Still unverified:** native Gradle/APK, EAS builds, iOS builds, device runtime,
visual contrast/blur bounds, startup performance, push delivery, calls, OAuth,
Supabase and Paystack integration. There is no JDK/Android SDK/device here;
backend/payment public environment values and Android OAuth config are missing.
These changes are reviewable, not certified for production release.

The sections below retain the earlier SDK 56 checkpoint evidence and history.

## SDK 56 checkpoint record

**SDK 56 is applied and has passed the available clean-install, static, test,
prebuild, and Android JS-bundle checks. SDK 57 is the next migration step.** The
sequence is 53 → 54 → 55 → 56 → 57; no release was skipped. The current
baseline is Expo 56.0.23 / RN 0.85.3 with New Architecture enabled. This is not
a native APK or device validation: this sandbox has no JDK, Android SDK,
`adb`, emulator, iOS toolchain, or device.

Scope is `whisper-native/` only. No web/Next.js/Capacitor project was changed.

## 1. Crash investigation carried forward from SDK 53

The earlier report described a death about 24.9 seconds after opening the
signed-out screen and intermittent deaths during later navigation.

- **Auth/network timeout:** React Native `fetch` had no transport timeout; the
  app's Supabase REST/Auth budget was 25 seconds. That matched the reported
  timing. `lib/supabase.ts` now uses a 10-second budget, and the existing error
  classification converts a timeout into the normal offline/retry path rather
  than an unhandled fatal.
- **Android blur transition crash:** SDK 53's `expo-blur` 14.1.x configured its
  Android view against the activity root during construction. Expo issue
  [expo/expo#37904](https://github.com/expo/expo/issues/37904) documents the
  screen-transition root-capture problem and fix. SDK 54's `expo-blur` 15.0.8
  defers setup until attachment and chooses the nearest `react-native-screens`
  Screen. SDK 55 introduced explicit Android `BlurTargetView` references: one
  ambient target and per-tab scene targets for the dock. SDK 56 retains this
  real Dimezis blur; it has not been replaced with a static tint. Exact rendered
  bounds/output still require device validation.
- **Evidence limits:** the crash timeline and Expo issue explain likely causes,
  but only a device run can confirm that the user's specific native crash is
  gone. The JS crash guard cannot catch a native main-thread fatal.

## 2. Earlier sequential steps

### SDK 54

| Area | Selection | Reason/status |
| --- | --- | --- |
| Expo / React Native | Expo 54.0.37, React 19.1.0, RN 0.81.5, Router 6.0.24 | SDK 54 patch set. |
| Architecture / animation | `newArchEnabled: false`; Reanimated 3.19.5; no Worklets | Explicit temporary SDK 54 opt-out requested for this migration; re-enabled at SDK 55. |
| Audio | `expo-audio` 1.1.1; `expo-av` removed | Recorder, voice-note player, send chirp, and call ring APIs migrated without removing behavior. |
| WebRTC config plugin | v13.0.0 | SDK 54-compatible plugin; upgraded sequentially at SDK 55 and 56. |

SDK 54 previously passed clean install, typecheck, 198/198 tests, config, Android
prebuild, and Android JS export.

### SDK 55

- Expo 55.0.31 / React 19.2.0 / RN 0.83.10 / Expo Router 55.0.18.
- Enabled New Architecture; aligned Reanimated 4.2.1 and Worklets 0.7.4, with the
  Worklets Babel plugin last.
- Android min API 24, compile/target API 36, Build Tools 36.0.0, NDK
  27.1.12297006.
- Upgraded WebRTC config plugin to v14; Google Sign-In to 16.1.5 (retaining its
  Original in-app API and Supabase token exchange); InCall Manager to 4.3.0.
- Added `scripts/apply-native-patches.mjs` to remove the background-remover's
  hardcoded AGP 7.2.1 classpath and use Expo/RN's root AGP. A clean install
  verified the patch.
- Added the SDK 55 Android blur target wiring; removed the obsolete
  `android.edgeToEdgeEnabled` app config property after prebuild warned it was
  unsupported.
- SDK 55 passed 201/201 tests, typecheck, Expo config, clean Android prebuild,
  and Android JS export before advancing.

## 3. SDK 56 changes and compatibility choices

| Area | SDK 56 selection | Reason/status |
| --- | --- | --- |
| Expo / React Native | Expo 56.0.23; React / React DOM 19.2.3; RN 0.85.3; Router 56.2.21 | SDK 56 baseline. |
| Architecture / animation | `newArchEnabled: true`; Reanimated 4.3.1; Worklets 0.8.3; Babel preset 56.0.20; TypeScript 6.0.3 | SDK-matched New Architecture stack. |
| Gesture / native modules | Gesture Handler 2.31.2; Screens 4.26.2; SVG 15.15.4; View Shot 5.1.0; WebView 13.16.1 | Expo SDK 56 compatible set, including the photo/capture path. |
| WebRTC | `react-native-webrtc` 124.0.8; config plugin 15.0.2 | Plugin peer accepts Expo >=56; retains calling infrastructure. Native linking/runtime still needs a device build. |
| Google Sign-In / call routing | Google Sign-In 16.1.5; InCall Manager 4.3.0 | Retains Original in-app sign-in, Supabase ID-token exchange, and speaker/earpiece/Bluetooth routing. Both expose broad RN/Expo peer ranges; native runtime remains unverified here. |
| Background removal | `@jacobjmc/react-native-background-remover` 1.0.2 and the idempotent postinstall patch | Keeps the codegen-backed feature and avoids the upstream AGP 7.2.1 conflict. Verified on clean install. |
| Expo Router | Router-owned `Tabs` from `expo-router/js-tabs`; `useIsFocused` from `expo-router`; direct `@react-navigation/*` dependencies removed | SDK 56 reports external React Navigation packages as incompatible. The five-tab layout, custom glass dock, lazy screens, focus behavior, and badge store are retained on Expo Router's SDK-owned APIs. |
| React Native API changes | Replaced removed `StyleSheet.absoluteFillObject` with `StyleSheet.absoluteFill`; used `globalThis`; removed unsupported StatusBar `translucent`/`backgroundColor` props | RN 0.85 / SDK 56 type/runtime compatibility; generated edge-to-edge handles the transparent status surface. |
| Android blur | `expo-blur` 56.0.4; existing `BlurTargetView` refs and Dimezis method | SDK 56 preserves the stable Android blur API and explicit content target. Real bounds and visuals need a device pass. |
| Android edge-to-edge | No app-level `android.edgeToEdgeEnabled`; SDK-generated project sets `edgeToEdgeEnabled=true` | Avoids the obsolete config warning and keeps safe-area-aware screens. |

Expo SDK 56 default template: [package.json](https://github.com/expo/expo/blob/sdk-56/templates/expo-template-default/package.json).
React Native Android catalog: [RN 0.85.3 `libs.versions.toml`](https://github.com/facebook/react-native/blob/v0.85.3/packages/react-native/gradle/libs.versions.toml).

## 4. SDK 56 verification

| Check | Result |
| --- | --- |
| Clean install (`npm ci`) | **Pass**; 858 packages installed and the background-remover AGP patch ran. npm reports 50 advisories. |
| TypeScript (`npm run typecheck`) | **Pass** (`tsc --noEmit`) after RN 0.85 API updates. |
| Tests (`npm test`) | **Pass: 201/201**, including SDK 56 dependency/navigation guards, chat behavior, auth/realtime, notification actions, photo/view-once, audio, and crash regressions. |
| Expo dependency check (`EXPO_OFFLINE=1 npx expo install --check`) | **Pass:** dependencies up to date; Expo cautions that offline validation is unreliable. |
| Expo config | **Pass**; `sdkVersion=56.0.0`, `newArchEnabled=true`. |
| Clean Android prebuild | **Pass**; New Architecture, min API 24, compile/target API 36, Build Tools 36.0.0, edge-to-edge true. No obsolete edge-to-edge warning. |
| Android JS export | **Pass**; Metro bundled 2,311 modules and emitted ~5.8 MB Hermes bytecode plus source map. This proves JS/module resolution only, not native linking. |
| Environment preflight | **Blocked for live backend functions:** Supabase URL/key and Paystack public key are unset. The Google services config also lacks the Android OAuth client for `com.whisper.app`. |
| Native Gradle / APK / device tests | **Unavailable:** no JDK, Android SDK, `adb`, emulator, iOS toolchain, or physical device. No claim of runtime, payment, OAuth, notification delivery, call, or blur success is made. |

Prebuild also reports that SDK 57 is now recommended (`expo` 57.0.7 / RN 0.86.0). SDK 56 remains the current step here; SDK 57 is the next requested migration and must be audited before changes.

### Dependency audit

After a non-forced `npm audit fix`, `npm audit` reports **50 advisories** (16
moderate, 34 high, 0 critical). Remaining recommendations would cross SDK or
styling/framework majors (e.g. Expo 44/Router 58, Tailwind 4, NativeWind/RN
major downgrades); do not apply `--force` during the SDK migration. Re-audit at
SDK 57 and consider only overrides that remain compatible and pass the full
suite.

## 5. Feature preservation

No feature was removed as a migration shortcut. Chat delete/pin/reply and unread
badges, Supabase auth and Realtime, FCM V1 action buttons, photo send and
view-once claim/cache, payments, calls, feeds, social routes, and platform glass
paths remain in source. The 201-test suite and Android JS export cover source
behavior and bundle resolution; backend delivery and native visual behavior
still require environment configuration and device testing.

## 6. Next steps

1. Use the current fixed Arena branch checkpoint and complete the SDK 57 forensic
   audit; migrate 56 → 57 only after confirming suitable versions for WebRTC,
   Google auth, InCall Manager, background removal, notifications, and blur.
2. At SDK 57, rerun clean install/postinstall, typecheck, tests, dependency
   validation, clean prebuild, Android export, and audit. Stop if an essential
   dependency lacks a suitable replacement or if more than three crashes arise.
3. Then refine the glass system with targeted native material surfaces; preserve
   real Android blur and avoid blurring every card/list row.
4. Finish with real Android Gradle/device and iOS/EAS preview/production builds
   once toolchains, credentials, and environment values are available.
