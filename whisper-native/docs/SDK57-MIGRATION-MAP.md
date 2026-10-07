# Expo SDK 57 migration map

**Scope:** `whisper-native/` only.  
**Safe SDK 56 checkpoint:** `b8e5548` (`Migrate Whisper Native through Expo SDK 56`) on `arena/4e4f5b05-whisper`.  
**Starting point:** clean, tested SDK 56 tree; do not fold the preceding SDK 56 work into claims about SDK 57.

## Starting baseline and official target

| Area | Validated SDK 56 baseline | SDK 57 target / decision |
|---|---|---|
| Expo | `~56.0.23` | Expo template uses `~57.0.27`; update via SDK 57's compatibility map, not a blanket major-version bump. |
| React / React DOM | `19.2.3` | `19.2.3` (template baseline). |
| React Native | `0.85.3` | `0.86.3` (SDK 57 template). |
| Expo Router | `~56.2.21`, uses `expo-router/js-tabs` | `~57.0.25`; SDK 57 still exports the `js-tabs` entry point. Re-run typecheck, route/export, and Android bundle checks. |
| Reanimated / Worklets | `4.3.1` / `0.8.3` | `4.5.1` / `0.10.1`; preserve `react-native-worklets/plugin` as the final Babel plugin. |
| Gesture Handler | `~2.31.1` | `~2.32.0`. |
| Glass | Expo Blur `~56.0.4`; app-wide `GLASS_LEVELS` and `safeBlur` | Add `expo-glass-effect ~57.0.4` as a direct dependency. Use native Liquid Glass only when runtime/platform support is present; keep theme-aware BlurView/solid fallbacks elsewhere. |
| Android toolchain | compile/target API 36, New Architecture on, Android prebuild validated | RN 0.86.3 catalog: min API 24, compile/target API 36, Build Tools 36.0.0, NDK `27.1.12297006`, AGP `8.12.0`, Kotlin `2.1.20`. Keep existing app overrides only where they differ intentionally; verify generated Gradle files after clean prebuild. |

Sources: [SDK 57 template package](https://github.com/expo/expo/blob/sdk-57/templates/expo-template-default/package.json), [RN 0.86.3 Android catalog](https://github.com/react/react-native/blob/v0.86.3/packages/react-native/gradle/libs.versions.toml), [Expo Glass Effect README](https://github.com/expo/expo/blob/sdk-57/packages/expo-glass-effect/README.md), [GlassView API](https://github.com/expo/expo/blob/sdk-57/packages/expo-glass-effect/src/GlassView.types.ts), [Expo Blur API](https://github.com/expo/expo/blob/sdk-57/packages/expo-blur/src/BlurView.types.ts).

## Compatibility audit: essential native dependencies

| Dependency / feature | Locked baseline and evidence | Migration treatment / risk |
|---|---|---|
| `@config-plugins/react-native-webrtc` | `15.0.2`; npm peer requirement is Expo `>=56`. | Meets the SDK 57 Expo peer range. Keep the version unless SDK 57 install/prebuild or a native build proves a concrete incompatibility. Test plugin config and retain calling permissions/routes. |
| `react-native-webrtc` | `^124.0.8`; peer requirement RN `>=0.60`; M124 native WebRTC. | The broad peer range is not proof of RN 0.86 native build support. Preserve M124 and validate clean prebuild/export; APK/device call tests remain required outside this environment. Do not silently remove calling. |
| `react-native-incall-manager` | `^4.3.0`; peer requirement RN `>=0.40`. | Broad peer range; native audio-routing behavior cannot be proven by JS checks. Keep existing call lifecycle and report missing device validation. |
| `@react-native-google-signin/google-signin` | `^16.1.5`; Expo peer `>=52`, React/RN wildcard. | Peer range permits SDK 57; Android OAuth client configuration is environment-specific. Preserve native config plugin, URL scheme, session flow, and honest missing-client warning. |
| `react-native-view-shot` | `5.1.0`; peers React `>=18`, RN `>=0.76`. | Peer range covers the SDK 57 baseline. Keep share-card capture behavior and run type/bundle tests. |
| Paystack WebView | `react-native-paystack-webview ^5.1.0`; `react-native-webview 13.16.1` pinned directly. | Wildcard peers; retain the known SDK-compatible WebView pin and public-key gating. Test checkout UI paths where possible; never expose secret keys. |
| Background remover | `@jacobjmc/react-native-background-remover ^1.0.2`; React/RN wildcard; local postinstall patch handles AGP compatibility. | Re-run postinstall and clean prebuild against AGP 8.12. Do not delete the patch or claim native image processing works without a native build/device check. |
| Reanimated / Worklets | SDK-managed pair; Babel plugin must be last. | Upgrade both from SDK 57's map and keep plugin order. Search for worklet/type regressions; run tests and Android JS export. |
| Blur target wrapper | `lib/safeBlur.tsx` imports Expo Blur's built implementation through a relative `node_modules` path; Babel aliases app-level `expo-blur` imports to this wrapper. | High-risk package-layout coupling. Confirm SDK 57 package paths/types after install; keep explicit `BlurTargetView` refs, no invalid Android target, no self-sampling, and a contrast-safe fallback. Avoid routing all imports around the wrapper. |

Peer-range checks above are necessary but not sufficient for native binary compatibility. The absent Android/iOS toolchains and devices are explicit release-validation gaps, not evidence of success or failure.

## Architecture and feature surfaces to preserve

- **Root/runtime:** Expo Router root stack, launch and error boundaries, theme hydration gate, splash handoff, session provider, app-level error handler and crash guard.
- **Navigation:** lazy five-tab JS tab navigator; central unread/message badges; tab-owned blur targets so the dock samples the active scene. The Expo Router SDK 57 source still ships `js-tabs.js` and its tab types.
- **Auth/security:** Supabase session and refresh handling, Google sign-in plugin, secure public/private environment separation, account theme reconciliation. Do not bake unset secrets into config or bundles.
- **Messaging:** realtime DMs, delete/pin/reply, unread counts, photo send/view-once, stickers, voice notes and playback, call routing and push actions.
- **Social/feed:** public feed, profile/follow, friends/presence, notifications, analytics and creator paths.
- **Payments:** Paystack public-key gating and server-side verification; coins and transaction screens. No secret-key exposure.
- **Native service/config:** Expo Audio migration, Notifications/FCM V1 plugins, Android toolchain overrides, Google Sign-In, camera/media permissions and postinstall native patch.
- **Glass:** existing central theme palettes/levels, auth kit, general `GlassCard`/`GlassRow`, popup/sheet surfaces, and Dimezis blur target policy. Refine a few reusable high-value surfaces (dock, auth/card chrome and suitable modal controls); do not add blur to every row or nest multiple large live blurs. Keep list/repeated surfaces inexpensive and preserve legible text in both themes.

## Implementation sequence and acceptance checks

1. Keep the `b8e5548` SDK 56 checkpoint intact; change only this native project.
2. Upgrade Expo/RN core and use SDK 57's compatibility resolver to update Expo modules. Add the SDK-matched glass package; do not force peer versions or mass-update unrelated libraries.
3. Re-run `npm ci`, `npm run typecheck`, the full test suite, Expo dependency validation and config inspection. Update migration guards so they assert SDK 57, not SDK 56.
4. Clean Android prebuild and JS export; inspect generated SDK/minSdk/AGP/New Architecture values and warning output. Keep generated build output out of Git.
5. Perform the selective reusable glass work only after the SDK 57 install/type surface is known. Re-check safe-area, system bars, keyboard, modal centering, contrast, and that no repeated-list blur was added.
6. Run final lint/diff hygiene and document unperformed Gradle/APK, EAS credential, OAuth, and real-device checks. Do not infer native runtime behavior from Metro export.

## Known environment limits at the SDK 56 checkpoint

The clean SDK 56 baseline passed `npm ci`, typecheck, 201 tests, offline Expo dependency validation, config inspection, clean Android prebuild, and Android JS export (2,311 modules). Android native Gradle/APK, EAS builds, iOS/native runtime, emulators/`adb`, and real-device flows are unavailable here. `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, and `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` are unset, and the Android OAuth client config is incomplete. Repeat all applicable JS/config checks after SDK 57; report credential-dependent and native/device checks as unverified.
