# Whisper Native — Global "Fully Native" Opportunity Audit

**Date:** 2026-12-24 · **Branch:** `arena/e81917c5-whisper` · **Scope:** `whisper-native/` only (no code changed)
**Question:** What in the Whisper native app can be made fully native / globally native so it runs stabler and smoother like WhatsApp or Snapchat, while still staying on Expo so EAS builds keep working — and will that actually make it respond instantly?

---

## 0. Short answer first

**Whisper Native is already substantially native.** It is not a WebView or Capacitor wrapper. Before looking for changes, here is the actual baseline in this checkout:

| Layer | Current implementation | Native? |
|---|---|---|
| Build | Expo SDK 57, RN 0.86.3, Hermes, New Architecture (`newArchEnabled: true` in `plugins/withWhisperAndroid.js`), ARM-only ABIs, R8 on production profiles, EAS `apk`/`play` profiles | ✅ |
| Tabs | `expo-router/unstable-native-tabs` → `UITabBarController` on iOS, `BottomNavigationView` on Android (`app/(tabs)/_layout.tsx`) | ✅ |
| Navigation | `react-native-screens` stack, native slide/fade transitions (`lib/transitions.ts`), `enableFreeze(true)` on covered screens (`app/_layout.tsx`) | ✅ |
| Images | `expo-image` (SDWebImage / Glide), `recyclingKey`, downscaling, memory/disk cache (`components/LoadingImage.tsx`, `TimelineImage.tsx`) | ✅ |
| Lists | `@shopify/flash-list` in feed, inbox, notifications, friends, coin history, feed search, blocklist; inverted `FlatList` deliberately in chat (`app/conversation.tsx:3036`) | ✅ native recycling |
| Animation | Reanimated 4.5.1 + Worklets on UI thread in 84 files; Lottie (native) for animated emoji; Skia GPU shader lazy-loaded for message dissolve | ✅ mostly UI-thread |
| Storage | `expo-sqlite` with SQLCipher, `react-native-mmkv` (Nitro), `expo-secure-store`, durable outbox + local-first sync (`lib/localFirst/*`) | ✅ |
| Push | Custom Kotlin `WhisperMessagingService`, `WhisperPushJob`, `WhisperPushBootReceiver`, `WhisperSoundChannels.kt`, native notification reply, custom sound channels, renderer v11 | ✅ |
| Calls | Custom Kotlin `WhisperCallService`, `WhisperIncomingCallService.kt`, pure-Android `WhisperIncomingCallActivity.kt` lock-screen UI, `CallKeep`/PushKit, `InCallManager`, `react-native-webrtc`, native audio routing + proximity | ✅ |
| Media/editor | `WhisperPhotoPrep` (Glide bounded native decode), native composer paste + typing caret plugins, targeted native share with caption, App Links | ✅ |
| Custom native UI | ~7,200 lines of config plugins + Kotlin/ObjC in `plugins/` (29 plugins in `app.json`) | ✅ |

**So the honest answer to "can we make it fully native like WhatsApp?" is nuanced:**

1. There is **no single switch** that turns an Expo/React Native app into WhatsApp. WhatsApp and Snapchat are hand-written Kotlin/Java/Objective-C/C++ apps with their own rendering pipelines and JS-free UI loops. Whisper's screens are native views, but they are *reconciled from Hermes JS*; any React state change still crosses JS → Fabric → UI thread.
2. **Yes**, there are concrete global places where JS or snapshot-based rendering is still doing work that the OS can do itself, or where native code already written in this repo is sitting unused. Fixing those is the realistic path to "WhatsApp-like smoothness" on a 4 GB Android phone.
3. **No measured FPS/latency improvement can be promised from an audit.** This sandbox has no JDK, adb, emulator or physical device (prior audits explicitly report `npm run native:check`, `test:push-jvm`, `measure:android` as SKIPPED). `scripts/measure-android.mjs` exists for the required before/after device protocol. Any percentage claim here would be fiction.

---

## 1. The single biggest finding: a native GPU blur engine is built and wired, but unused

**Evidence:**
- `plugins/android/NativeBlurView.kt` (318 lines), `plugins/android/NativeBlurViewManager.kt`, `plugins/ios/NativeBlurView.m` (146 lines) implement `RenderEffect.createBlurEffect()` on Android 12+ (API 31+) and `UIVisualEffectView` on iOS. They are copied into `android/` and `ios/` on every prebuild by `plugins/withWhisperNativeChrome.js`, registered as `NativeBlurView` and `WhisperNativeTabBlur`, and listed in `app.json`.
- `components/native/NativeBlurView.tsx` is the JS wrapper for it.
- **Zero files import `components/native/NativeBlurView.tsx`.**
- Instead, every glass surface goes through `lib/safeBlur.tsx` → `@react-native-community/blur` (`AndroidBlurView` / Dimezis BlurView), which **captures the window into a bitmap and blurs the snapshot**. `plugins/android/NativeBlurView.kt` itself documents why this was written: *"copies the window into a bitmap, scales it down, runs a blur over that snapshot... the most expensive thing the app was doing."*
- `scripts/patch-native-tabs.cjs` injects a **second** Dimezis `BlurView` under the Android `BottomNavigationView` with `setupWith(contentView).setBlurRadius(14f)` and `setBlurAutoUpdate(!translucent)` — i.e. a continuous scene bitmap capture underneath the dock while scrolling.
- `lib/glassBudget.ts` limits card glass to 7 routes; `lib/safeBlur.tsx` disables live blur on Android except where `allowLiveBlur` is passed.

**Global native opportunity (highest impact on scroll smoothness):**
Unify all chrome glass on the GPU path — `View.setRenderEffect` (API 31+) / `UIVisualEffectView` (iOS), with the native tab-bar blur using a render-thread effect or a static material rather than `setBlurAutoUpdate(true)`. This removes per-frame bitmap allocation, copy and software blur from *every* scroll under a header, dock, sheet or popup.

**Important caveat (from the code itself):** `View.setRenderEffect` blurs a view's *own* render node, not pixels behind it, so wiring this is an architectural job (render-thread effect on the content view / plate composition), not a one-line alias swap. `NativeBlurView.kt` already contains the `setTargetView` logic and an explicit `onDetachedFromWindow` cleanup to avoid a permanently blurred app. Needs a **new native build**, device verification of blur correctness and reduced-transparency QA.

---

## 2. Complete list of globally implementable native changes

Ordered by expected global impact. "OTA" = JS/config-only against existing 1.4.1 binary; **"New APK/IPA"** = requires EAS native build because native code, manifest or native dependencies change.

### Tier A — Global native/OS ownership (biggest smoothness wins)

| # | Area | Current state (evidence) | Native change | EAS | Expected effect | Risk |
|---|---|---|---|---|---|---|
| **A1** | **Glass / blur everywhere** | Unused `NativeBlurView` GPU engine; live `@react-native-community/blur` snapshots + patched Dimezis tab-bar blur with autoUpdate (`lib/safeBlur.tsx`, `scripts/patch-native-tabs.cjs`) | Route all chrome, sheets, popups and the dock through GPU `RenderEffect` / `UIVisualEffectView`; no bitmap capture under scroll | **New build** | Largest expected win for scroll FPS and memory churn on Android 12+, especially on 4 GB phones | Medium-high: must verify blur visuals & teardown; retain API <31 fallback |
| **A2** | **5-second JS splash floor** | `lib/startup.ts`: `MIN_SPLASH_MS = 5_000`, `MAX_SPLASH_MS = 9_000`; `components/BootSplash.tsx` draws SVG + text + Reanimated overlay on top of the ready route; OS splash in `app.json` | Make reveal **readiness-driven**: keep native `expo-splash-screen` until session/theme/first route are ready, then hand off immediately; shorten or remove the fixed 5 s choreography floor (direct-chat launch already bypasses it) | OTA | **Largest perceived "instant open" win.** ~5 s of forced wait disappears on warm/cold launches | Product/design decision: the 5 s choreography is documented as an explicit requirement in `docs/PERFORMANCE.md` |
| **A3** | **Android back / swipe-back** | `app.json` `predictiveBackGestureEnabled: false`, manifest `android:enableOnBackInvokedCallback="false"`, `components/SwipeBackScreen.tsx` implements edge pan in RNGH + Reanimated with `runOnJS` pop on every eligible screen | Move to OS-managed Predictive Back (`OnBackInvokedCallback` / react-native-screens v5) so Android renders the finger-following back preview natively with zero JS per frame | **New build + dep upgrade** | Genuine system-grade back animation; removes a JS gesture layer from every pushed screen | High: `plugins/withWhisperAndroid.js:143` documents that enabling the flag on screens v4 breaks `hardwareBackPress` (expo/expo#39092); needs v5/RN upgrade + full back-gesture QA |
| **A4** | **Native touch acknowledgement** | `SpringPressable` already uses native `android_ripple` + UI-thread Reanimated spring; `onPress` still goes through RN JS responder; every `onPressIn` calls `runOnUI(measure(host))` for coin-burst origin | Keep RN `Pressable` (RNGH `Pressable` previously crashed `event.stopPropagation()` at 19 call sites), but stop measuring on every press — measure lazily only when a coin tip can occur; rely on native ripple + UI-thread spring for instant feedback | OTA | Small global reduction in per-press UI-thread work; ripple already acknowledges tap even when JS is busy | Low. **Do not** swap back to RNGH Pressable |

### Tier B — Global JS / bridge hot paths (typing, keyboard, root tree)

| # | Area | Current state (evidence) | Native change | EAS | Expected effect | Risk |
|---|---|---|---|---|---|---|
| **B1** | **Typing sparks / text input** | Native caret bridge (`WhisperTypingCaret` / `WhisperCallService.measureTypingCaret`) → `requestAnimationFrame` → `input.measureInWindow` → `emitTypingSpark` (`lib/typingCaret.ts`) → `TypingSparks` `measureInWindow` → React `setSparks` → up to 18 `Animated.View` particles (`components/TypingSparks.tsx`), throttled to 60 ms | Either (a) draw the burst in a small custom native overlay view (Kotlin `View` / iOS `UIView`) fed by one event per burst — zero React renders and zero extra `measureInWindow` hops — or (b) disable sparks globally / on low-RAM devices | (a) **New build**; (b) OTA | Directly improves typing latency and caret smoothness in every field, chat composer and search box | (a) Medium custom native view; (b) design change |
| **B2** | **Keyboard lift** | `components/KeyboardShift.tsx` + `lib/keyboardLift.ts`: RN `Animated.Value`, `measureInWindow` on the focused input, multiple `setTimeout` retries, root + modal instances | Replace with a native keyboard-aware component (`react-native-keyboard-controller` `KeyboardAvoidingView` / native inset-driven lift), or rely on `softwareKeyboardLayoutMode: "resize"` + native insets | **New build** (new native dep) | Fewer bridge round-trips and timer-driven jumps when opening/closing keyboard, sheets and chat composer | Medium: must re-verify every sheet, modal and `PopupTextInput` on Android + iOS |
| **B3** | **Root-level Paystack WebView provider** | `app/_layout.tsx` wraps the entire app in `PaystackProvider` from `react-native-paystack-webview` whenever the public key is set; only `lib/paystack.ts` uses it | Move the provider to the coins/premium route subtree only (context or lazy mount) | OTA | Smaller root provider tree on every screen, less SDK JS evaluated at launch | Low–medium: verify checkout still opens after deep links |
| **B4** | **Redundant global blur-target plumbing** | `app/_layout.tsx` wraps app in two `BlurTargetView`s and a `BlurTargetContext`; `lib/safeBlur.tsx` explicitly ignores `blurTarget` and `blurTargetTag` (`_target`, `_tag`), while `PopupBackdropHost` still uses `target={appContentTarget}` | Keep the one target used by `PopupBackdropHost`, remove the dead target/context plumbing (or repurpose for A1's native content-view target) | OTA | Smaller mount tree, less confusion for A1 | Low |
| **B5** | **Always-mounted global layers** | Root mounts `CoinBurstLayer` (full-window View), `TypingSparks`, `KeyboardShift`, `LanguagePreferenceSync`, `TermsGate`, `SocialFollowPrompt`, `AnnouncementPrompt`, `PremiumExpirationReminder`, `BackgroundPresencePrompt`, `BanGate`, `CallSessionProvider`, `LocalFirstRuntime` simultaneously | Audit which can be route-scoped, lazy, or `AppState`-paused; keep push/call/auth gates always on | OTA | Modest reduction in per-frame layout/subscription work on low-end devices | Medium: global overlays have subtle ordering dependencies |
| **B6** | **OTA check on load** | `app.json`: `updates.checkAutomatically: "ON_LOAD"`, `fallbackToCacheTimeout: 0` | Switch to `ON_FOCUS` or explicit `checkForUpdateAsync()` inside `scheduleUiWork` after first paint | **New build** (app.json native config) | Removes a startup network check contending with session/theme restore | Low; keep `UpdateReadyPrompt` behavior |
| **B7** | **Startup AsyncStorage reads** | 37 files still reference AsyncStorage, including `lib/ThemeProvider.tsx` (`whisper-theme`) and `lib/sessionRestore.ts`; `lib/storage.ts` already provides synchronous MMKV with fallback | Move remaining startup-critical reads to MMKV (already in the binary) with one-way migration | OTA | Fewer async bridge hops before first route | Low–medium; preserve legacy migration |
| **B8** | **Per-screen JS entrance animation** | `components/SpringScreen.tsx` animates `progress 0 → 1` with `withSpring` + a 700 ms rescue timer on every mounted scene, on top of native stack transitions in `lib/transitions.ts` | Remove the JS scene entrance where the native stack already provides slide/fade | OTA | One less animated layer and timer per navigation; avoids "double animation" | Low; visual QA on auth/modals |

### Tier C — Native rendering pipeline tuning (global across lists and media)

| # | Area | Current state | Native change | EAS | Expected effect | Risk |
|---|---|---|---|---|---|---|
| **C1** | **List virtualization** | FlashList 2.3.3 in 7+ screens; chat transcript intentionally uses inverted `FlatList` (`app/conversation.tsx:3036`); SDK recommendation is FlashList 2.0.2 (mismatch flagged in `docs/PERFORMANCE-AUDIT-2026-12-22.md`) | Evaluate transcript on FlashList v2 with measured before/after; tune `estimatedItemSize` / `overrideItemLayout` / `windowSize` globally; do **not** blind-downgrade FlashList | OTA (or dep change → new build) | Lower mounted-view count in very long threads | Medium-high: transcript has inverted layout, autoscroll and variable bubble heights; already documented as tricky |
| **C2** | **Image pipeline** | 19 files use `expo-image`; `LoadingImage` and `Avatar` use `recyclingKey`, `allowDownscaling`, cache policies; a few RN `Image` calls remain (`BootSplash.tsx`, `conversation.tsx` `NativeImage`) | Standardize every image surface on `expo-image` + native downscaling; use thumbnails for list cells and originals only on open (already done for feed photos) | OTA | Small, incremental memory/decode win | Low |
| **C3** | **SVG in recycled rows** | `react-native-svg` imported by 33 files; `Background.tsx` is a full-window static SVG (fine), but some per-row glyphs are SVG | Replace per-row SVG with native font glyphs (`@expo/vector-icons/Ionicons` already subpath-imported in `BrandIcon.tsx`) or pre-rasterized PNGs (already done for native tab icons) | OTA | Less native view inflation while flinging dense lists | Low; visual parity check |
| **C4** | **Lottie / Skia** | `AnimatedEmojiMessage.tsx` uses native `lottie-react-native` with playback budget; `DissolveRow.tsx` lazy-imports `TextDustCanvas.tsx` Skia shader only on deletion | **Keep as is** — already native GPU renderers, lazily loaded | — | No gain from rewriting | — |

### Tier D — Native integrations already global (keep, do not rewrite)

These are already as native as an Expo app can be and are the reason push/calls feel OS-integrated:

- `plugins/withWhisperPushRecovery.js`, `plugins/pushRecoverySources.js`: FCM delivered by `WhisperMessagingService` + `WhisperPushJob` + boot receiver, independent of the React runtime.
- `plugins/withWhisperIncomingCall.js`, `plugins/android/WhisperIncomingCallService.kt`, `WhisperIncomingCallActivity.kt`, `plugins/callAudioSources.js`, `withWhisperCallKeep.js`, `withWhisperCallService.js`: native lock-screen call UI, ringtone/sound channels, audio device/proximity handling, CallKit/PushKit, Telecom connection service.
- `plugins/android/WhisperSoundChannels.kt`, `plugins/notificationRendererVersion.js`, `backgroundNotificationReply`: native notification channels, sounds and RemoteInput reply.
- `expo-sqlite` (SQLCipher), `react-native-mmkv`, `expo-secure-store`, `lib/localFirst/*`, `lib/outbox.ts`: native encrypted DB + memory-mapped store + durable send queue.
- `withWhisperPhotoPrep.js` (Glide bounded decode), `withWhisperComposerPaste.js`, `withWhisperTypingCaret.js`, `withWhisperShareCaption.js`, `withWhisperAppLinks.js`: native photo prep, composer paste, caret geometry, targeted share, verified App Links.
- `enableFreeze(true)`, `NativeTabs`, `lib/uiWork.ts`, `screenWorkListeners`: native screen freezing + native tab keep-alive + JS work deferred around native transitions.

### Tier E — Native/build bloat worth trimming

| # | Item | Evidence | Change | EAS |
|---|---|---|---|---|
| **E1** | `expo-dev-client` linked in release builds | `app.json` includes `expo-dev-client` plugin; `plugins/withWhisperAndroid.js:773` says SDK 57 keeps the dev-client family linked in every build | Evaluate conditional dev-client only for development/preview profiles to cut release APK size and startup initialization | **New build** (config) |
| **E2** | Dead styling deps | `babel.config.js` and `metro.config.js` removed NativeWind; no component uses `className`; `nativewind`, `tailwindcss`, `react-native-css-interop`, `react-native-web`, `react-dom` remain in `package.json` | Remove unused deps from `whisper-native/package.json` | OTA/lockfile; no runtime effect (already tree-shaken), improves install/audit surface |
| **E3** | Single-purpose heavy native deps | `@shopify/react-native-skia` (2 files), `lottie-react-native` (2 files), `react-native-qrcode-svg` (1 file), `react-native-paystack-webview` (1 file) | Keep Skia/Lottie (already lazy/native); Paystack WebView cannot be "fully native" without replacing the payment SDK — don't touch without a payment migration | — |

---

## 3. What this will and will not do for "instant like Snapchat / WhatsApp"

**Where real gains are plausible (on a 4 GB Infinix-class Android phone):**
- **Cold launch perceived speed** — A2 (removing the 5 s splash floor) is the only change that turns "5.5 seconds before I can tap" into "as soon as the OS finishes restoring the session". This is the single most visible difference versus WhatsApp/Snapchat.
- **Scroll under blurred chrome** — A1 removes per-frame bitmap capture during feed/inbox/transcript flings; on a low-end GPU this is the classic source of dropped frames.
- **Typing and keyboard feel** — B1/B2 remove multiple bridge round-trips and React renders per keystroke and on keyboard open.
- **Back navigation** — A3 gives OS-rendered back previews instead of a JS gesture layer (only after the screens v5 upgrade).
- **Steadiness / stability** — B3/B4/B5/B8 reduce the number of always-mounted providers, timers and layers competing for the JS thread during transitions; they also reduce long-session memory pressure.

**What no native-component swap can fix while staying on Expo:**
- Network latency to Supabase and `/api/*` (message send, feed refresh, media claims). No app-side native view makes a slow radio instant; the existing local-first SQLite + outbox + optimistic UI (`lib/localFirst`, `lib/outbox.ts`, `docs/NATIVE-INSTANT-INTERACTIONS.md`) is the correct answer here and is already in place.
- JS reconciliation of large component trees (`app/conversation.tsx` is 250 KB, `app/friends.tsx` 108 KB, `app/(tabs)/notifications.tsx` 84 KB). Native UI components still receive props from Hermes JS; the JS thread remains the frame-budget ceiling if it is overloaded.
- Paystack checkout (WebView SDK), WebRTC media transport (native libs, but signaling in JS), and camera/photo-picker latency (already native OS pickers).
- Snapchat's camera-first instant capture is a product architecture (a native camera pipeline always warm in memory), not a UI component. Achieving that would mean a dedicated native camera module plus Expo config plugin — possible, but a large separate project, not a global perf switch.

**Honest verdict:** A1 + A2 + B1 + B2 are the changes most likely to make Whisper *feel* dramatically closer to WhatsApp/Snapchat in daily use. They will **not** make every interaction literally instant, and **no FPS or millisecond figure can be asserted without an on-device before/after run** using `scripts/measure-android.mjs` (`am start -W`, `dumpsys gfxinfo framestats`, `meminfo`, `batterystats`).

---

## 4. EAS compatibility and release discipline

Every item above stays inside the Expo model — `app.json`, `eas.json`, `plugins/*` (config plugins + authored Kotlin/ObjC) and JS/TS. **No ejection to bare workflow, no loss of `eas build` or `eas update`.**

- **JS-only / OTA-compatible:** A2, A4, B1b, B3, B4, B5, B7, B8, C1–C3, E2 — requires matching native runtime `1.4.1` (`runtimeVersion.policy: "appVersion"`).
- **Requires a new EAS native build (and version/runtime bump so OTA cannot hit older binaries):** A1, A3, B1a, B2, B6, E1, plus any dependency change in C1.
- `npm run check:ota` and `npm test` (238 test files, ~1,754 assertions in the last full run) plus `npm run typecheck`, `native:check` (needs JDK), `test:push-jvm`, `test:sounds-jvm` and device measurement are the gates to run per change.
- The repo has 29 plugins in `app.json`; several patch `node_modules` at `postinstall` (`scripts/apply-native-patches.mjs`). Adding another native surface increases patch/EAS maintenance — measure first, change one group at a time.

---

## 5. Recommended order (pending your approval — nothing changed yet)

1. **A2 — readiness-driven splash handoff** (OTA, biggest instant-feel win, lowest risk).
2. **A1 — unify global glass on the already-written RenderEffect / UIVisualEffectView engine** (new native build, biggest scroll win; also retire the autoUpdate tab-bar snapshot).
3. **B1 + B2 — native typing sparks overlay & native keyboard handling** (typing/keyboard feel).
4. **B3 + B4 + B5 + B8 — prune root provider/animation/plumbing overhead** (OTA cleanup).
5. **B6 + B7 — OTA check off the startup path, MMKV for remaining startup reads.**
6. **A3 — OS Predictive Back** (only after evaluating react-native-screens v5 / RN upgrade).
7. **E1/E2 — release bloat cleanup** last, after device measurements confirm no regressions.

**Before step 2 or any native change:** capture a baseline on a real device with `node scripts/measure-android.mjs --label before --runs 5`, then repeat with `--label after` and `--compare`. That is the only way to answer "is it actually faster?" with numbers.
