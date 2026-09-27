# Building the Whisper APK

Everything below is about the **native Android build** of `whisper-native`: why
it used to fail, what makes it work now, and how to check the APK before
installing it on a phone.

Commands first, reasoning after.

```bash
cd whisper-native
cp .env.example .env      # fill in EXPO_PUBLIC_SUPABASE_URL / _ANON_KEY
npm install
npm run apk               # prebuild → assembleRelease → verify, prints the path
```

The result is `android/app/build/outputs/apk/release/app-release.apk`, installable
with `adb install -r <path>` and signed with the standard debug keystore (fine for
sideloading, not for Play).

---

## 1. Why the project would not build

`whisper-native/android/` contained **four committed files and nothing else**:

```
android/app/build.gradle
android/build.gradle
android/gradle.properties
android/gradle/wrapper/gradle-wrapper.properties
```

No `settings.gradle`, no `gradlew`, no `gradle-wrapper.jar`, no `app/src/**`, no
`AndroidManifest.xml`, no `MainActivity.kt`. The folder is generated code —
`.gitignore` says `/android` — but those four files were committed anyway, and a
fragment of a native project is worse than none at all:

| What you ran | What happened |
| --- | --- |
| `npx expo run:android` | Expo checks for `app/build.gradle`, `build.gradle`, `AndroidManifest.xml` and `MainApplication`. Three of the four were missing, so it printed *"The android project is malformed, would you like to clear the project files and reinitialize them?"* — and if you answered **No**, it warned *"Continuing with malformed native projects"* and tried to build a folder with no manifest, no Gradle wrapper and no sources. |
| `cd android && ./gradlew …` | `./gradlew: No such file or directory` — the wrapper was never committed. |
| `eas build` | The uploaded archive contains `android/`, so EAS Build treats the project as *bare* and builds that folder instead of running `expo prebuild`. Same missing wrapper, same failure — and had it worked, the APK would have come from stale config rather than `app.json`. |

The committed files were also a generation behind. They pinned **AGP 8.3.2,
Kotlin 1.9.24, NDK 26.1.10909125, compileSdk 34, targetSdk 34 and a Gradle 8.6
wrapper**; Expo SDK 53 with React Native 0.79.6 requires **AGP 8.8.2, Kotlin
2.0.21, NDK 27.1.12297006, compileSdk 35, targetSdk 35** (all read from
`react-native/gradle/libs.versions.toml`). They also carried
`bundleInRelease: false` — a key from the old `react-native` Gradle plugin whose
meaning is "do not embed the JavaScript in a release build" (RN 0.79 no longer
reads it, but it shows what that folder was).

Three further traps in the same area:

* **`react-native-webview` was not a dependency.** `react-native-paystack-webview`
  imports it, but only as a transitive package: autolinking reads *this* project's
  `package.json`, so no `RNCWebViewPackage` was ever added to the app. The Coin
  Store had a WebView with no native view behind it. It is now pinned to exactly
  `13.13.5` — the version Expo SDK 53 ships — so it links and cannot float to 14.x.
* **The coin screen could throw on its own.** `lib/paystack.ts` called
  `usePaystack()`, which throws when no `PaystackProvider` is mounted — and
  `app/_layout.tsx` mounts that provider only when a Paystack key is configured.
  It now reads `PaystackContext` and reports "payments aren't set up in this
  build" instead of dying.
* **The two source JPGs (~1.6 MB) were inside the JS bundle**, because
  `app/(auth)/onboarding.tsx` and `components/BootSplash.tsx` `require()`d them as
  image fallbacks — which also made them impossible to exclude from the EAS
  upload. They now use the small `assets/welcome-fallback.jpg` /
  `assets/boot-fallback.jpg` copies, and the originals are design references only.

---

## 2. Why an installed APK could say "Whisper has stopped"

| Cause | How to tell | Status |
| --- | --- | --- |
| The APK had no JavaScript bundle at all (wrong/stale native project, or a release built by a tool that skipped bundling) | Launch dies before the splash finishes; `npm run verify:apk` reports a missing or non-Hermes `assets/index.android.bundle` | Prevented — the folder is regenerated from `app.json` on every build, and `npm run apk` verifies the artifact |
| The **Capacitor shell** at the repository root was installed instead (or on top) — it declares the same `com.whisper.app` but is signed with a different key | `adb uninstall com.whisper.app` then install the new APK | Explainable — the two projects share a package name |
| Wrong CPU libraries for the phone (x86-only APK, or an emulator build on a phone) | `verify:apk` prints the ABIs it found | Prevented — ARM-only, both 32- and 64-bit |
| `minSdkVersion` above the phone's Android version | `verify:apk` prints minSdk/targetSdk | Prevented — minSdk 24 (Android 7.0) is pinned |
| A native module missing at runtime (the WebView case above) | `adb logcat` shows `NoClassDefFoundError` / `RNCWebView not found` | Fixed — webview is a direct dependency |
| Anything else native | The real stack trace is in logcat, never in the "has stopped" dialog | See §6 |

Get the trace before guessing:

```bash
adb logcat -d | grep -i -E "FATAL|AndroidRuntime|UnsatisfiedLink|dlopen"
```

A `dlopen failed: … not 16 KB aligned` line means a native library predates
16 KB page support; a `NoClassDefFoundError` means a module was not linked into
the build; `Unable to load script` means the bundle is missing.

---

## 3. Where the settings live now

Nothing about the native project is hand-written any more. `android/` is
generated, gitignored, and reproducible:

```
app.json                          app identity, permissions, plugins
plugins/withWhisperAndroid.js     the Android build settings (below)
eas.json                          every profile builds an APK, not an .aab
.easignore                        EAS uploads sources only → always prebuilds
scripts/build-apk.mjs             npm run apk
scripts/verify-apk.mjs            npm run verify:apk
tests/android-build.test.mjs      `npm test` guards all of the above
```

`plugins/withWhisperAndroid.js` writes these into the generated
`android/gradle.properties`:

| Setting | Value | Why |
| --- | --- | --- |
| `android.minSdkVersion` | `24` | Android 7.0 and up, i.e. every Android 8+ phone. Expo maps this property straight onto its Gradle version catalog, so it survives SDK upgrades. |
| `android.compileSdkVersion` / `android.targetSdkVersion` | `35` | What SDK 53 / RN 0.79 are built for, and what Android 15/16 expect. |
| `android.buildToolsVersion` | `35.0.0` | Matches the SDK. |
| `reactNativeArchitectures` | `arm64-v8a,armeabi-v7a` | Real phones only. Dropping x86/x86_64 removes a second copy of every `.so`. Override with `WHISPER_ABIS=…` for an emulator. |
| `newArchEnabled` | `false` | The app and its native modules are the legacy-architecture set; flipping this is a separate, tested change. |
| `hermesEnabled` | `true` | Hermes bytecode — smaller and faster than JSC. |
| `expo.useLegacyPackaging` | `true` | Compressed `.so` inside the APK. Use `false` only for a Play release (16 KB page-size checks). |
| `android.enableBundleCompression` | `true` | The Hermes bundle is stored deflated. |
| `android.enableProguardInReleaseBuilds` | `false` | R8 stays off: stripping classes that WebRTC/WebView/InCallManager reach by reflection is a device-test question, not a default. |
| `android.enableShrinkResourcesInReleaseBuilds` | `false` | JS looks its assets up by name through `getIdentifier`, which the resource shrinker cannot see. |
| `expo.webp.enabled` / `expo.webp.animated` | `true` / `false` | The launch art and every sticker are WebP; animated WebP costs ~3 MB and is unused. |
| `android.packagingOptions.pickFirsts` | `libcrypto`, `libssl`, `libc++_shared`, `libreact_native_jni`, `libjscexecutor` | Several libraries ship these; without the list, packaging fails with *"2 files found with path 'lib/arm64-v8a/libcrypto.so'"*. |
| `org.gradle.jvmargs` | `-Xmx4096m -XX:MaxMetaspaceSize=1024m` | Enough heap for an R8-free release build. Lower it on a small machine if Gradle is killed. |

Two opt-in knobs, both off by default:

```bash
WHISPER_ABIS=arm64-v8a,armeabi-v7a,x86_64 npm run apk   # for an emulator
WHISPER_ABI_SPLIT=1 npm run apk                        # one APK per ABI (≈ half the size each)
```

---

## 4. Size: what is in the APK

Measured on this repository (2026-09-27) with the exact bundling command Gradle
runs for a release build
(`npx expo export:embed --platform android --dev false --minify true …`):

| Part | Before | Now |
| --- | --- | --- |
| Bundled assets (`res/`) | 7.6 MB | **1.8 MB** |
| Files copied | 83 | 64 |
| Ionicons font | 18 families ≈ 3.5 MB | 1 file, 443 KB |
| Launch art | 5.0 MB of PNG | 347 KB of WebP |
| Source JPGs in the bundle | 1.6 MB | not bundled |
| JS bundle | 4.29 MB minified | 4.29 MB → Hermes bytecode, deflated in the APK |
| CPU architectures | 4 | 2 (arm64-v8a, armeabi-v7a) |

The WebP re-encode is the big one: `welcome-base`, `welcome-orbit`,
`share-card-ghost` and `boot-art` were losslessly derived PNGs of *photographs*,
which PNG is bad at. Quality 90 WebP measures 44–48 dB PSNR against the original
— indistinguishable on a phone screen — at a tenth of the size. The pixel
dimensions are unchanged, which `tests/splash.test.mjs` asserts from the file
headers, and `scripts/build-launch-assets.py` writes the same format if the art is
ever regenerated.

Remaining levers, in order of payoff:

| Saving | Change | Cost |
| --- | --- | --- |
| ~40 % | `WHISPER_ABI_SPLIT=1` (one APK per ABI) or ship an `.aab` | Two files to hand out instead of one |
| ~3–5 MB | Remove `expo-dev-client` for release builds | Lose the dev-client workflow; keep it for development |
| ~2–4 MB | Turn R8 on (`android.enableProguardInReleaseBuilds=true`) + keep rules per native module | Needs a full device pass: WebRTC, WebView, InCallManager, Google Sign-In |
| ~2 MB | `expo.useLegacyPackaging=false` on a Play release | Only relevant once Play's 16 KB checks apply |
| ~0.4 MB | Bundle a subset of the sticker set | Fewer reactions available |
| ~0.2 MB | Compress `assets/splash.png` (2760²) | Native splash re-check |

**The debug keystore is used for release builds.** That is the Expo template's
behaviour and it is what makes a self-built APK installable; it is also why
`sideloading is not a Play upload`. When you do want a real release key, add
`android/app/build.gradle` signing overrides through a config plugin (never by
editing the generated folder).

---

## 5. Android 8 → Android 16

* **Floor: API 24 (Android 7.0), pinned.** Every Android 8+ phone is covered with
  margin, and `npm run verify:apk` fails the artifact if the manifest ever reports
  `minSdk > 26`.
* **Ceiling: API 35 target.** Android 15 and 16 run the app with the behaviour it
  was tested against; `expo.edgeToEdgeEnabled` is on and the screens use safe-area
  insets, which is what Android 15+ requires anyway.
* **Both ABIs:** `arm64-v8a` (every 64-bit phone) and `armeabi-v7a` (older/cheaper
  32-bit phones). A single universal APK, so nothing to choose when installing.
* **16 KB page sizes:** React Native 0.79.6 and WebRTC M124 (`react-native-webrtc`
  124.0.8) ship 16 KB-aligned libraries, and legacy packaging means the `.so`
  files are extracted at install rather than mapped out of the APK. If a future
  native dependency breaks this, `adb logcat` says so in one line (§2).
* **Android 13+ notifications:** `POST_NOTIFICATIONS` is declared and requested.
* **Android 12+ Bluetooth routing:** `BLUETOOTH_CONNECT` is declared (runtime
  request is a follow-up; without it a call plays through the earpiece).
* **No foreground services.** The app never calls `getDisplayMedia`, so WebRTC's
  `MediaProjectionService` is never started and no `FOREGROUND_SERVICE*`
  permission is needed — which is exactly why Android 14's foreground-service
  rules cannot crash the app at launch.

---

## 6. Same app as the dev run, by construction

`npx expo start --dev-client`, `npx expo run:android` and `npm run apk` all read
the *same* `app.json` and the same config plugin, and every one of them runs
`expo prebuild` first. There is no second copy of the native project to drift.
What differs is only what has to:

* the **bundle** — Metro's dev server versus the Hermes bytecode embedded in the
  APK. `expo-updates` is not installed, so a release build can never silently
  download a different JS bundle: what is in the APK is what runs;
* the **`.env`** — `EXPO_PUBLIC_*` values are inlined when the bundle is built, so
  the APK carries the values that were present at build time. Building without a
  `.env` produces the localhost fallback; `expo prebuild` warns loudly, and
  `WHISPER_REQUIRE_ENV=1` turns that warning into a failed build.

## 7. Commands

```bash
# Release APK, verified (JDK 17 + Android SDK 35 required)
npm run apk

# Re-verify an APK you already have — ABIs, minSdk, bundle, signature, category sizes
npm run verify:apk -- android/app/build/outputs/apk/release/app-release.apk

# Native project only (no Gradle): after changing app.json or native deps
npm run android:clean          # expo prebuild --platform android --clean

# Development client on a connected phone
npm run android                # expo run:android (prebuilds if needed)
npx expo start --dev-client

# Cloud build, no Android SDK on your machine
npx eas-cli build --platform android --profile preview       # installable APK
npx eas-cli build --platform android --profile production    # APK + versionCode bump

# Emulator (x86_64) — ARM-only APKs will not install there
WHISPER_ABIS=arm64-v8a,armeabi-v7a,x86_64 npm run android:clean
npm run android

# Guards
npm test            # includes tests/android-build.test.mjs
npm run typecheck
```

## 8. Rules for this folder

1. **Never commit `android/`.** It is generated and gitignored; a partial copy is
   what broke the build (§1). Change the native project through `app.json` or the
   config plugin, then regenerate.
2. **After adding a native dependency:** `npx expo install <pkg>` (it picks the
   SDK-compatible version), then `npm run android:clean`, then rebuild. A JS
   reload cannot add a native module to an installed app.
3. **Bump `android.versionCode` in `app.json`** for each APK you hand out; Android
   refuses to install an older version over a newer one.
4. **Keep `minSdkVersion` at 24** unless you have decided to drop the oldest
   phones — `tests/android-build.test.mjs` will fail otherwise, on purpose.
5. **Run `npm run verify:apk` on anything you ship**, and read §2 first if a phone
   says "has stopped": the answer is in `adb logcat`, not in the dialog.
