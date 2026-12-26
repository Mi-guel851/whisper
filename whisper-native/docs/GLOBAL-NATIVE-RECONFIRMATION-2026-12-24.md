# Whisper Native — Global Reconfirmation Report

**Date:** 2026-12-24 · **Branch:** `arena/e81917c5-whisper`
**Companion docs:** `docs/GLOBAL-NATIVE-UPGRADE-AUDIT-2026-12-24.md`, `docs/GLOBAL-NATIVE-IMPLEMENTATION-2026-12-24.md`

## Short answer

- **Tiers & components:** Every tier was dispositioned and every *safe, API-verified* item was implemented; two items from the earlier implementation claim were **wrong** and have been corrected during this reconfirmation (see below). Typing spark carets and the 5 s splash window remain intact.
- **Errors / bugs globally:** 0 TypeScript errors, **1,779 / 1,779 tests pass**, clean `npm ci` and Android Hermes export. A blanket "no bugs anywhere on a device" **cannot be proven** without a JDK, Android device, and EAS native build — this sandbox has none.
- **Swipe navigation (new):** Snapchat-style edge swipes now move between the five top-level tabs as well as back from pushed pages; see the section below.
- **Dead files / navigation:** **No dead navigation** (180 static destinations, 72 route files, all resolve). There are **7 genuinely unused app source files** plus test-pinned aliases and build/type helpers among the 34 static-scan candidates — they are not runtime navigation or screen code.
- **Responsiveness:** Gains are **plausible but unmeasured**; there are no FPS, cold-start, memory or latency numbers. No native swap makes a React Native + Supabase app instant like WhatsApp/Snapchat.

---

## Bugs found during reconfirmation and fixed

1. **A1 `setFrameRate(30f)` would have broken the EAS Kotlin build.** `@react-native-community/blur` 4.4.1 bundles Dimezis `BlurView` `version-2.0.4`; its `BlurViewFacade` exposes only `setBlurEnabled`, `setBlurAutoUpdate`, `setFrameClearDrawable`, `setBlurRadius`, `setOverlayColor`. **`setFrameRate()` does not exist.** Reverted `scripts/patch-native-tabs.cjs` and `tests/native-tab-blur-patch.test.cjs` to the verified baseline `setupWith(contentView).setBlurRadius(14f)`, and corrected the implementation report. A1 is now honestly marked **not implemented (upstream API blocker)**, not "partially implemented".
2. **B7 legacy theme migration was short-circuited on native.** `lib/storage.ts`'s `kvGetAsync()` returns `kvGet()` immediately when `kvIsNative()` is true and never consults AsyncStorage, so the initial `readStoredTheme()` would have silently dropped an installed user's `whisper-theme` preference on upgrade. Fixed with a guarded one-way `migrateLegacyTheme()` that reads AsyncStorage once on the first MMKV miss and copies the value into MMKV before returning it.

Both fixes were re-verified with `npm ci`, `tsc --noEmit`, `npm test`, `glass:coverage -- --check`, `check:ota`, and an Android Hermes export.

---

## Tier / component reconfirmation (industry-standard check)

| Tier | Component / area | Verified status | Evidence |
|---|---|---|---|
| **A1** | Android native tab-bar blur + global GPU material | **Baseline retained; GPU unification blocked** | `patch-native-tabs.cjs` emits `setupWith(contentView).setBlurRadius(14f)`, verified in installed `TabsContainer.kt`; upstream `BlurViewFacade` has no frame-rate setter; `View.setRenderEffect` cannot sample behind the dock. |
| **A2** | 5 s splash floor | **Preserved by request** | `lib/startup.ts`, `components/BootSplash.tsx`, `app.json` OS splash untouched; `MIN_SPLASH_MS=5000`, `MAX_SPLASH_MS=9000`. |
| **A3** | Android Predictive Back | **Blocked by dependency** | `plugins/withWhisperAndroid.js:143` — `react-native-screens` v4 + `hardwareBackPress` conflict (expo/expo#39092). |
| **A4** | Press-origin measurement | **Intentionally kept** | `SpringPressable` already skips tab/disabled presses; `pressedOrigin` drives `MorphSheet` and `CoinBurst`. |
| **B1** | `components/TypingSparks.tsx` | **Implemented, sparks intact** | `measureInWindow` bounds cached at mount and `onLayout`; caret bridges, `lib/typingCaret.ts`, `lib/typingSparks.ts`, 3 particles/burst unchanged. |
| **B2** | `components/KeyboardShift.tsx` | **Implemented (safe portion)** | Focus switch calls `apply()` directly, no per-field `setTimeout(0)`; `useNativeDriver: true` and keyboard-show settle timer preserved. |
| **B3** | `app/_layout.tsx` root `PaystackProvider` | **Implemented** | Removed unused WebView SDK provider (`usePaystack` has 0 callers; hosted checkout via `Linking`); `BackgroundPresencePrompt` now consistently mounted. |
| **B4 / B5** | Dead `BlurTargetContext.Provider` / always-mounted layers | **Implemented** | Context provider removed; `BlurTargetView`, `PopupBackdropHost`, `FeedDrawerOverlay`, all gates and `TypingSparks` intact. |
| **B6** | `app.json` OTA check | **Implemented** | `checkAutomatically: "MANUAL"`; `components/UpdateReadyPrompt.tsx` still checks 3.5 s after first paint and on resume; comment updated. |
| **B7** | `lib/ThemeProvider.tsx` | **Implemented + migration fixed** | `kvGetAsync`/`kvSetAsync`/`kvDeleteAsync` + guarded one-way AsyncStorage → MMKV migration; 0 `AsyncStorage.` calls left in the provider. |
| **B8** | `components/SpringScreen.tsx` rescue | **Intentionally kept** | 700 ms timer guards documented cold-launch opacity-0.01 bug. |
| **C1–C4** | Lists, images, SVG, Lottie/Skia | **Already tuned / deliberate** | FlashList v2 windowing, tuned inverted transcript `FlatList`, 19 `expo-image` files with `recyclingKey`, vector badges pinned to web parity, lazy native Skia/Lottie. |
| **D** | Native services/integrations | **Already native** | FCM recovery, native call Activity/service, CallKeep/InCallManager/WebRTC, SQLCipher + MMKV + outbox, `NativeTabs`, `enableFreeze(true)`. |
| **E1** | SDK 57 dev-client in release | **Intentionally kept** | `withWhisperAndroid.js:773` — removing it breaks EAS development builds. |
| **E2** | Dead styling deps | **Implemented** | Removed `nativewind`, `react-native-css-interop`, `tailwindcss`; moved `react-native-web`/`react-dom` to devDeps; deleted `global.css`, `tailwind.config.js`, `nativewind-env.d.ts`; `npm ci` 901 → 859 packages. |
| **E3** | Single-purpose heavy deps | **Kept** | Skia/Lottie native & lazy; hosted Paystack checkout needs a payment migration to replace. |

---

## Verification results (final state)

| Check | Result |
|---|---|
| `npm ci --no-audit --no-fund` | **Passed**, 859 packages; postinstall patches applied; installed `TabsContainer.kt` line 174 = `setupWith(contentView).setBlurRadius(14f)` |
| `./node_modules/.bin/tsc --noEmit` | **Passed**, 0 errors |
| `npm test` | **1,779 passed, 0 failed, 0 cancelled, 0 skipped** (239 test files; 1,771 previous + 8 tab-swipe) |
| `npm run glass:coverage -- --check` | **`docs/GLASS-COVERAGE.md` is current** (76 routes) |
| `EXPO_NO_TELEMETRY=1 CI=1 EXPO_OFFLINE=1 npx expo export --platform android` | **Passed**, Hermes bundle ~12 MB |
| `npm run check:ota` | **Passed**, runtime `1.4.1`, channel `production` |
| `npm run native:check`, `test:push-jvm`, `test:sounds-jvm`, `measure:android` | **Not run** — no JDK / Kotlin compiler / adb / Android device in this sandbox |
| `npm run check:env` | **Not run** — no Supabase/Paystack keys configured in sandbox |

---

## Snapchat-style swipe navigation (added on reconfirmation)

| Surface | Gesture | Implementation |
|---|---|---|
| Pushed pages (chat, profile, settings, …) | Back swipe | iOS native interactive pop (`PUSH_TRANSITION`); Android `components/SwipeBackScreen.tsx` UI-thread edge pan + `router.back()` coalescing, overlay gate and reduced-motion respect (already present). |
| Top-level tabs (Home ↔ Discover ↔ Inbox ↔ Whispers ↔ Profile) | Left/right swipe | **New:** `lib/tabSwipe.ts` pure policy + `components/TabSwipeNavigator.tsx` UI-thread RNGH/Reanimated layer, mounted by `app/_layout.tsx#screenWithAssistant` on the `(tabs)` route only. Calls `openTab` (one native dock, never pushes a second); bounded drag feedback, 260 ms cooldown, haptic tick. |

**Gesture ownership (why corridors, not full-width):** the five tab screens contain horizontal `ScrollView`/`FlatList` rails (Home people rail, Discover topic/story rails, Inbox ring rail, filter chips). A full-width pan would fight those native scrollers for the same touch, so touch-down is limited to 40 dp left/right corridors above the dock. Android's far-left 24 dp is reserved for the OS back gesture; the dock region, open overlays (`swipeBackGate`), reduced-motion mode, vertical-dominant drags and non-tab routes all fail the pan before activation. Verified by 8 new tests in `tests/tab-swipe-navigation.test.mjs`. Full-width Snapchat-style panning is possible later only if those horizontal rails are converted to explicit gesture ownership.

---

## Global bug audit & instant-open fix (final pass)

See `docs/GLOBAL-BUG-AND-INSTANT-OPEN-AUDIT-2026-12-24.md` for the full audit. Summary:
- **Reported bug fixed:** Settings from Profile opened with Android's 400 ms `slide_from_bottom` (the 180 ms duration is iOS-only) + modal window + JS entrance. Now a 150 ms native fade (120 ms iOS), plain push, frame-1 content; all Android pushes use the same fast fade, iOS keeps its 220 ms slide.
- **3 real navigation bugs fixed:** Home header bell, `AppHomeDetails` "View all", and `HomeHero` "Open whispers" pushed `ROUTES.WHISPERS` (stacking a duplicate `NativeTabs` navigator). Now all go through `openTab("notifications", { pathname })`, pinned by a global static regression test.
- **New swipe-down exit:** top-edge pull-down dismiss on `settings`, `coins`, `create-whisper`, `change-password`, `whisper` (`lib/swipeDown.ts`, `components/SwipeDownDismiss.tsx`), sharing the back lock and overlay gate with edge swipe-back and tab swipes.
- **Final verification:** **1,786 passed / 0 failed / 0 skipped**, `tsc` 0 errors, glass coverage current, Android Hermes export ~12 MB, `check:ota` runtime `1.4.1` / channel `production`.

## Dead-file audit: all 34 static-scan candidates classified

The scan covered 640 source files with alias, plugin, entrypoint, script and test resolution. **None of the 76 `app/**` route files was unreferenced.** Classification:

**7 genuinely unused application files (0 runtime refs, 0 test refs, ~354 lines total):** `components/FabButton.tsx`, `components/MessagingStatus.tsx`, `components/discover/DiscoverAmbient.tsx`, `components/discover/SoftGlow.tsx` (explicitly "retired"), `lib/anonMessageSuggestions.ts`, `lib/passwordChange.ts`, `lib/verificationEligibility.ts`. Not deleted in this pass — deleting is a separate cleanup decision, not a native-tier change.

**12 live or test-pinned UI modules (false positives):**
`lib/backgroundNotificationReply.ts` (**live** via `index.js` headless task), `lib/feedRank.ts` (**live** via `lib/feed.ts`), `lib/sheetPresentation.tsx` (**live** via `components/Sheet.tsx` and `PopupTextInput.tsx`), `components/Toast.tsx` (documented re-export alias of `lib/toast.tsx`), `components/GlassView.tsx`, `components/PushDeliveryStatus.tsx`, `components/TabIcon.tsx`, `components/coins/BalanceShimmer.tsx`, `components/coins/CoinPremiumCard.tsx`, `components/coins/CoinUnlockGrid.tsx`, `components/navigation/TabPressTarget.tsx`, `components/verification/EligibilityCheck.tsx` (all pinned by regression tests or referenced by comments/contracts).

**15 config-plugin, script and type-helper files (not app code):**
`plugins/android/NativeBlurView.kt`, `NativeBlurViewManager.kt`, `plugins/ios/NativeBlurView.m` (copied into native projects by `plugins/withWhisperNativeChrome.js`), `plugins/android/WhisperIncomingCallActivity.kt` (copied by `plugins/withWhisperIncomingCall.js:397`), `plugins/notificationRendererVersion.d.ts` (required by `plugins/pushRecoverySources.js` and `withWhisperNotifications.js`), `types/expo-router.d.ts` (typed `expo-router/entry`), `scripts/check-local-first-runtime.mjs`, `scripts/perf-bench.mjs`, `scripts/test-call-audio-jvm.mjs`, and the 6 `scripts/native-check/stubs/*.kt` Kotlin compiler stubs used by `native:check`.

---

## Dead-navigation audit

- `tests/route-targets.test.mjs` (**7/7 pass**) derives the route table from `app/**` (72 route files) and checks every static destination in app source (`router.push/replace/navigate/dismissTo`, `pathname`, `href`, `redirect`) — **180 static destinations, 0 broken**; all 34 `ROUTES` constants resolve; `/guidelines` is explicitly absent and pinned; cold `/call` has a `canGoBack()` escape and back gestures never call `hangUp()`.
- `constants/routes.ts`: **34/34** values map to real `app/**` screens.
- Route-slug scan: only `/pinned-messages`, `/saved-messages`, `/blocked-keywords`, `/choose-platform` have zero inbound static pushes — they are intentional ComingSoon / legacy redirect shells (e.g. `/saved-messages` → `/saved`, `/choose-platform` → `/(auth)/signup`), not broken links.

---

## Will the app be more responsive?

**Plausible, targeted improvements — not proven:**
- B1 removes one async `measureInWindow` bridge round-trip per typing burst; caret coordinates and sparks unchanged.
- B2 removes one timer allocation per focus switch inside forms/chat.
- B3/B4/B5 shrink the always-mounted root tree by a WebView SDK provider + context provider (less mount work and fewer nodes on every screen).
- B6 avoids a startup CDN check contention; B7 makes startup theme reads memory-mapped MMKV.
- E2 drops ~42 packages from the dependency graph.

**Not fixed by any of these:** Supabase/API network latency, Hermes reconciliation of large component trees (e.g. `conversation.tsx` ~250 KB), Android scene-sampling blur cost under flings (A1's frame cap is unavailable in the bundled BlurView 2.0.4), and the deliberate 5 s splash floor.

**To verify on a device:** `node scripts/measure-android.mjs --label before --runs 5` on the current release APK, build a new EAS native binary with an `appVersion` bump (B6 + E2 require a native build; runtime version policy is `appVersion` = `1.4.1`), then `--label after --runs 5 --compare`. This gives real cold-start, PSS, `gfxinfo framestats` and battery numbers before any claim of WhatsApp/Snapchat-like smoothness.
