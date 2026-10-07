# Crash & Dependency Audit — 2026-10-07

Report for the "Whisper has stopped" pass: crash ~24.9 s after the sign-in
screen opens at the auth stage, plus intermittent deaths on other screens,
starting after the 2026-10-07 update (`121e5cd`, versionCode 3).

Scope: `whisper-native/` only. The Next.js/Capacitor web app was not touched.
No new dependencies were added.

## 1. Dependency audit (`package.json`, Expo SDK 53 / RN 0.79.6 / React 19.0.0)

| Package | Verdict |
| --- | --- |
| `expo-blur` 14.1.4 | **Known crash-causing on Android.** Its `ExpoBlurView.kt` calls `setupWith(activityRoot, RenderEffectBlur/RenderScriptBlur)` in the view **constructor**, before `experimentalBlurMethod` arrives; sampling the activity root while `react-native-screens` animates is the documented path to `IllegalStateException: Recording currently in progress` / `IllegalArgumentException: Software rendering doesn't support drawRenderNode` — native fatals, i.e. the "has stopped" dialog (expo/expo#37904, fixed only in expo-blur 15.0.0 / SDK 54). **Neutralized** (see §4); cannot be upgraded on SDK 53. |
| everything else | Compatible with SDK 53: reanimated 3.17, screens 4.11, gesture-handler 2.24, safe-area-context 5.4, svg 15.11, webview 13.13, async-storage 2.1, google-signin 13.3, navigation 7 / expo-router 5, webrtc 124 + `@config-plugins/react-native-webrtc` 12, nativewind 4 + css-interop + tailwind 3. No deprecated packages in the tree. |
| Native linking | `expo prebuild --platform android --clean` runs every config plugin (webrtc, google-signin, notifications, `withWhisperAndroid`, `withWhisperNotifications`) and autolinking cleanly; `package.json` needs no changes. `@jacobjmc/react-native-background-remover` autolinks without a config plugin — watch-listed, not implicated. |
| Config, not deps | `check:env` still fails: `EXPO_PUBLIC_SUPABASE_URL/ANON_KEY/PAYSTACK_PUBLIC_KEY` unset → any APK built without the EAS `production` environment ships the localhost fallback and sign-in cannot work. |

`npx react-native doctor` (sandbox): Common ✓ (node, npm); Android ✗ ×6 — no adb, no JDK, no Android Studio, no `ANDROID_HOME`, no gradlew/SDK; Metro not running. **Therefore no Android build, install or on-device test is possible in this sandbox** — see §6 for what was run instead. `npx react-native clean` ran; with no generated `android/` checked in (gitignored by design) there was nothing Android-side to clean.

## 2. Auth crash investigation

- `lib/session.tsx`: `getSession()` is already raced against a 3.5 s budget (`bounded`), failure opens the signed-out surface; `onAuthStateChange` still delivers a late session. Handled, not a hang.
- `lib/supabase.ts` transport budget: RN `fetch` has **no** timeout; the app's budget for `rest/v1` + `auth/v1` was **25 000 ms**. The reported death — "about 24.9 s after that screen opened" (the crashGuard's own wording) — sits exactly at that abort window: the hung auth request's budget abort was the only timed event at that offset. **Now 10 000 ms**, and the abort's `TypeError("Network request timed out")` is transport-classified by `lib/errors.ts`, so screens fall back to cache / "Can't reach Whisper. Check your connection and try again." instead of dying. Login/signup/forgot-password already route every catch through `safeErrorMessage`, which maps timeouts to that sentence.
- Native init on the auth screen: Google Sign-In is gated by `TurboModuleRegistry.get("RNGoogleSignin")` before the package is required, and `configureGoogleSignIn()` is wrapped in try/catch; `GoogleButton` is a pure view. Nothing native blocks the JS thread at the auth stage.
- The remaining auth-stage death surface is §3's native view, not a JS hang: the "has stopped" dialog is a **native** fatal, which the JS error guard cannot convert into a card.

## 3. Screen crash investigation

- Realtime: every `supabase.channel(...)` owner cleans up — coins, friends, conversation, dms, notifications, badges, CallSessionProvider, signaling, and `typingManager` (channel removed when the last listener unsubscribes). No leak found.
- Effects/navigation: startup/session/theme effects carry cancellation flags and unsubscribe returns; the root hardware-back handler reads navigation state through refs. No unguarded pattern found in the audited screens.
- Error boundaries: a `RootErrorBoundary` + `CrashWatch` incident card already wrap the tree at `app/_layout.tsx`, with `installJsErrorGuard()` at module scope. What they **cannot** catch is a native main-thread fatal — which is precisely expo-blur's failure mode, and why in-app screens kept dying after the auth flow was de-blurred: 55 `<BlurView>` mounts across 26 files still constructed the crash-prone native view inside screen transitions and Modals.

## 4. Fixes implemented (and why)

1. `lib/supabase.ts` — `QUERY_BUDGET_MS` 25 000 → **10 000** (the requested 10 s timeout on every Supabase rest/auth call; comment updated). Storage uploads and realtime stay exempt by design.
2. `lib/blur.ts` — `BLUR_METHOD` is now `Platform.OS === "android" ? "none" : "dimezisBlurView"`. iOS keeps the real frost; Android gets fill + hairline + EdgeGlow (the auth shell's proven look) until SDK 54.
3. `lib/safeBlur.tsx` (new) + `babel.config.js` alias `"expo-blur" → ./lib/safeBlur` — the mount gate: when the effective method is `"none"` the native view is **never constructed** (the prop alone cannot help; the constructor runs `setupWith` first). All 26 importing files are covered without touching them; the real view is imported by file path so the alias cannot recurse. Verified in the export's source map: `safeBlur` and the real `BlurView.js` both bundled.
4. `lib/ThemeProvider.tsx` — `bounded` now accepts `PromiseLike` (a PostgREST builder is thenable but not a `Promise` subtype). `tsc --noEmit` is now fully clean (previously 1 error).
5. Tests — `offline-cold-start` pin updated to the 10 s budget; `start-tap-crash` and `theme-screen-regressions` pins updated to the per-platform policy; new regression pin asserting the babel alias + mount gate exist.

Way back to real Android frost: SDK 54 / expo-blur 15 → set `BLUR_METHOD`'s android arm back to `"dimezisBlurView"` and delete the alias line. Documented in both files.

## 5. Verification run here

- `npm test`: **189/189 pass** (was 188; +1 new pin).
- `npm run typecheck`: **exit 0** (was exit 2).
- `npx expo prebuild --platform android --clean`: exit 0 — all config plugins + autolinking clean.
- `npx expo export --platform android`: exit 0, 6.95 MB hbc; re-run with `--source-maps` to prove the alias is live.

## 6. Not verified — needs a device

No JDK/Android SDK/adb/emulator exists in this sandbox (doctor §1), so "test on
Android after every change" is impossible here, and `react-native clean` + a
Gradle rebuild had nothing to act on. The two root causes above are the only
ones with documentary evidence (expo/expo#37904 for the native fatal; the 25 s
abort window for the 24.9 s death); both fixes are defensive-by-construction
(timeouts classify as transport failures; the native view simply never mounts
on Android). The next APK (versionCode 4) built from this tree is the first
artifact that can confirm it on hardware — the crashGuard card will name the
stage if anything still dies.
