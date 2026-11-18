# Building the Whisper APK

Everything below is about the **native Android build** of `whisper-native`: why
it used to fail, what makes it work now, and how to check the APK before
installing it on a phone.

**Current validated baseline:** Expo SDK 57.0.27, React 19.2.3, React Native
0.86.3, New Architecture enabled, compile/target SDK 36, Build Tools 36.0.0. The clean
prebuild and Android JS export pass; a native APK build still requires a local
JDK/Android SDK or EAS runner, and was not available in this sandbox.

Commands first, reasoning after.

```bash
cd whisper-native
cp .env.example .env      # fill in EXPO_PUBLIC_SUPABASE_URL / _ANON_KEY
npm ci                    # clean install; also applies the native compatibility patch
npm run apk               # prebuild → assembleRelease → verify, prints the path
```

The result is `android/app/build/outputs/apk/release/app-release.apk`, installable
with `adb install -r <path>` and signed with the standard debug keystore (fine for
sideloading, not for Play).

---

## 1. Why the project would not build

Before the SDK migration, `whisper-native/android/` contained **four committed
files and nothing else**:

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
  `13.16.1`, the SDK 57-compatible release, so autolinking includes it and it
  cannot float to 14.x.
* **The coin screen could throw on its own.** `lib/paystack.ts` called
  `usePaystack()`, which throws when no `PaystackProvider` is mounted — and
  `app/_layout.tsx` mounts that provider only when a Paystack key is configured.
  It now reads `PaystackContext` and reports "payments aren't set up in this
  build" instead of dying.
* **The two source JPGs (~1.6 MB) were inside the JS bundle**, because
  `app/(auth)/onboarding.tsx` and `components/BootSplash.tsx` `require()`d them as
  image fallbacks — which also made them impossible to exclude from the EAS
  upload. Welcome now uses the compact `assets/welcome-fallback.jpg` only if
  its normal layers fail; the drawn launch scene needs no full-screen fallback.
  The originals remain design references only.

---

## 2. Why an installed APK could say "Whisper has stopped"

| Cause | How to tell | Status |
| --- | --- | --- |
| The APK had no JavaScript bundle at all (wrong/stale native project, or a release built by a tool that skipped bundling) | Launch dies before the splash finishes; `npm run verify:apk` reports a missing or non-Hermes `assets/index.android.bundle` | Prevented — the folder is regenerated from `app.json` on every build, and `npm run apk` verifies the artifact |
| The **Capacitor shell** at the repository root was installed instead (or on top) — it declares the same `com.whisper.app` but is signed with a different key | `adb uninstall com.whisper.app` then install the new APK | Explainable — the two projects share a package name |
| Wrong CPU libraries for the phone (x86-only APK, or an emulator build on a phone) | `verify:apk` prints the ABIs it found | Prevented — ARM-only, both 32- and 64-bit |
| `minSdkVersion` above the phone's Android version | `verify:apk` prints minSdk/targetSdk | Prevented — minSdk 24 (Android 7.0) is pinned |
| A native module missing at runtime (the WebView case above) | `adb logcat` shows `NoClassDefFoundError` / `RNCWebView not found` | Fixed — webview is a direct dependency |
| A credential inlined by mistake (service-role key, Paystack `sk_`) | `npm run verify:apk` reports it, and the prebuild refuses to build with one | Guarded — see §6b |
| Anything else native | The real stack trace is in logcat, never in the "has stopped" dialog | See §2 |

Get the trace before guessing:

```bash
adb logcat -d | grep -i -E "FATAL|AndroidRuntime|UnsatisfiedLink|dlopen"
```

A `dlopen failed: … not 16 KB aligned` line means a native library predates
16 KB page support (or the archive lost its 16 KB alignment — `npm run verify:apk`
now reads that out of the APK itself and says which library and which offset);
a `NoClassDefFoundError` means a module was not linked into the build;
`Unable to load script` means the bundle is missing.

---

## 3. Where the settings live now

Nothing about the native project is hand-written any more. `android/` is
generated, gitignored, and reproducible:

```
app.json                          app identity, permissions, plugins
plugins/withWhisperAndroid.js     the Android build settings (below)
eas.json                          one profile per delivery path (see §3b)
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
| `android.compileSdkVersion` / `android.targetSdkVersion` | `36` | SDK 57 / RN 0.86.3 and Android 16. |
| `android.buildToolsVersion` | `36.0.0` | Matches the SDK. |
| `reactNativeArchitectures` | `arm64-v8a,armeabi-v7a` | Real phones only. Dropping x86/x86_64 removes a second copy of every `.so`. Override with `WHISPER_ABIS=…` for an emulator. |
| `newArchEnabled` | `true` | SDK 57/RN 0.86 uses the New Architecture; this was enabled at SDK 55 after the explicitly requested SDK 54 opt-out and remains on. Reanimated 4 and Worklets are configured together. |
| `hermesEnabled` | `true` | Hermes bytecode — smaller and faster than JSC. |
| `expo.useLegacyPackaging` | `true`, or `false` under `WHISPER_UNCOMPRESSED_LIBS=1` | Compressed `.so` is smaller and is what a sideloaded APK wants. The Play release stores them uncompressed so Android 15's 16 KB-page devices can map them directly from the APK; that build is also the one `verify:apk` alignment-checks. |
| `android.enableBundleCompression` | `true` | The Hermes bundle is stored deflated. |
| `android.enableProguardInReleaseBuilds` | `false`, or `true` under `WHISPER_R8=1` | R8 plus resource shrinking is the Play profile's job. Default off: a developer's `npm run apk` must stay byte-for-byte the known-good build. |
| `android.enableShrinkResourcesInReleaseBuilds` | `false`, or `true` under `WHISPER_R8=1` | The resource shrinker only runs with R8, and it is exactly the tool that deletes assets the JS looks up by name — `res/raw/com_whisper_app_keep.xml` is written alongside the rules to keep them (see §3b). The name is package-scoped because Expo's Metro asset step also writes a `res/raw/keep.xml`; AGP would merge the two same-named files and discard one set of rules. |
| `expo.webp.enabled` / `expo.webp.animated` | `true` / `false` | The welcome layers and every sticker are WebP; animated WebP costs ~3 MB and is unused. |
| `android.packagingOptions.pickFirsts` | `libcrypto`, `libssl`, `libc++_shared`, `libreact_native_jni`, `libjscexecutor` | Several libraries ship these; without the list, packaging fails with *"2 files found with path 'lib/arm64-v8a/libcrypto.so'"*. |
| `org.gradle.jvmargs` | `-Xmx4096m -XX:MaxMetaspaceSize=1024m` | Enough heap for an R8-free release build. Lower it on a small machine if Gradle is killed. |

Four opt-in knobs, all off by default, each owned by a build profile:

```bash
WHISPER_ABIS=arm64-v8a,armeabi-v7a,x86_64 npm run apk   # for an emulator
WHISPER_ABI_SPLIT=1 npm run apk                        # one APK per ABI (≈ half the size each)
WHISPER_R8=1 npm run apk                               # R8 + resource shrinking + keep rules
WHISPER_UNCOMPRESSED_LIBS=1 npm run apk                # 16 KB-aligned, uncompressed .so (Play)
```

(There used to be a fifth, `WHISPER_NO_DEV_CLIENT=1`; it is gone since Expo
SDK 57 — see “On `expo-dev-client`” below.)

### 3b. The five delivery profiles

`eas.json` has one profile per delivery path, and the environment flags above are
what keep them honest. Nothing here is set by hand at build time — the profile
sets it, and `tests/android-build.test.mjs` asserts the matrix.

| Profile | Artifact | Version | `R8` | `UNCOMPRESSED_LIBS` | Use |
| --- | --- | --- | --- | --- | --- |
| `development` | APK | dev client | – | – | `npx expo start --dev-client` on a phone |
| `preview` | APK | release | – | – | the known-good comparison artifact: same code as production, none of its shrinking |
| `production` | **APK** (universal) | release | ✔ | – | the release APK you hand out — and what `eas build` uses with no `--profile` |
| `production-apk` | APK per ABI | release | ✔ | – | the same release, split per ABI: ~40 % smaller download, two files |
| `play` | **AAB** | release | ✔ | ✔ | Google Play only |

Why the split: an `.aab` is what Play delivers (per-device splits), and Play's
16 KB requirement is a property of the AAB's libraries, so the store build is the
one that pays the ~2 MB for uncompressed, aligned `.so`. An APK handed to a person
is one file for one device: `production` is that single universal file, and
`production-apk` splits by ABI instead — the ~40 % lever, which needs no store at
all. **Only `play` builds an `.aab`; every other profile produces something you
can `adb install`.**

**On `expo-dev-client`.** The package stays a dependency — the development
profile and `npx expo run:android` need it. Since Expo SDK 57, release builds
stop it shipping without any flag from this project: `expo-dev-launcher` and
`expo-dev-menu` compile a `src/disableInRelease/` no-op stub into their
release variant, and every one of their real dependencies is
`debugImplementation`-only, so a release APK cannot open the launcher or the
developer menu. The older approach — setting `WHISPER_NO_DEV_CLIENT=1` so the
plugin added an `expoAutolinking.exclude` line to `android/settings.gradle` —
was removed because SDK 57's `expo-dev-client` resolves
`project(":expo-dev-menu")` itself and fails Gradle the moment that project
is excluded from the build. `tests/android-build.test.mjs` asserts the
self-disabling stubs are present in the installed packages instead.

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
| Launch art | 5.0 MB of PNG | ≈480 KB: WebP layers + full PNG loader + native wordmark |
| Source JPGs in the bundle | 1.6 MB | not bundled |
| JS bundle | 4.29 MB minified | 4.29 MB → Hermes bytecode, deflated in the APK |
| CPU architectures | 4 | 2 (arm64-v8a, armeabi-v7a) |

The welcome screen again ships the historical `welcome-base.webp` and
`welcome-orbit.webp` files to match the requested photographic design. Their
hashes and pixel dimensions are pinned in `tests/splash.test.mjs`; a compact
61° JPEG composite is used only on image failure. `expo-image` downscales the
layers to their views, although real device memory has not been measured. The
square-padded native splash wordmark is a small PNG.

**The launch scene remains drawn.** No full-screen `boot-art.png` or boot
fallback is required at runtime. `components/BootSplash.tsx` composes the
black sky and star positions, wordmark, progress line and real text from the
measured layout; type is bounded by `maxFontSizeMultiplier={1.15}` and
`numberOfLines={1}`. This launch scene is separate from the restored welcome
artwork.

The one bitmap the scene still loads is the wordmark, and it is the *same* file the
platform frame shows: `assets/splash-logo.png` on `#000000` with a 220-point image
width. Android 12 hands the pre-JS frame a colour plus one centred, masked image —
no text view, no progress bar, no layout of any kind, which is why the taglines and
the loader line have always lived on this side of the handoff. Because the scene
draws the mark at 700 × (panelWidth / 878) of square field, its ink measures 475 of
the comp's 878 px — about 222 dp on a 411 dp panel — so the lettering the OS frame
was already showing arrives at the same place at the same size and only changes
hands. The configured launch PNG stays in a format Expo's prebuild pipeline
can decode without extra dependencies, and `expo-splash-screen` is hidden when that mark has
decoded (or after the 4 s watchdog), not after a full-screen picture has.

Remaining levers, in order of payoff:

| Saving | Change | Cost |
| --- | --- | --- |
| ~40 % | `WHISPER_ABI_SPLIT=1` (one APK per ABI) or ship an `.aab` — **implemented** (`production-apk`) | Two files to hand out instead of one |
| ~3–8 % *(estimated)* | R8 + resource shrinking with targeted keep rules — **implemented** (`WHISPER_R8=1`) | Needs a device pass before it is trusted; keep rules are WebRTC/WebView/InCallManager/Google-Sign-In aware |
| *(not measured)* | `expo-dev-client` ships as no-op stubs in release builds — automatic since SDK 57, no flag needed | None for users; the development profile keeps the full dev client |
| ~2 MB **cost** | `expo.useLegacyPackaging=false` on the Play build — **implemented** | It is the price of 16 KB page support on the store build |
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
* **Ceiling: API 36 target.** SDK 57 compiles and targets Android 16 (API 36).
  Edge-to-edge is enabled by the generated Expo Android project; the obsolete
  app-level `android.edgeToEdgeEnabled` property is intentionally absent. Runtime
  behavior still needs device verification.
* **Both ABIs:** `arm64-v8a` (every 64-bit phone) and `armeabi-v7a` (older/cheaper
  32-bit phones). A single universal APK, so nothing to choose when installing.
* **16 KB page sizes:** React Native 0.86.3 and WebRTC M124 (`react-native-webrtc`
  124.0.8) ship 16 KB-aligned libraries, and legacy packaging means the `.so`
  files are extracted at install rather than mapped out of the APK. If a future
  native dependency breaks this, `adb logcat` says so in one line (§2).
* **Android 13+ notifications:** `POST_NOTIFICATIONS` is declared and requested.
* **Notifications are drawn by the app, not the system.** Whisper's Android
  pushes are data-only, because a system-drawn notification cannot carry the
  Reply / Mark as read / Mute buttons and its large icon falls back to the
  launcher mark. The sender's face therefore travels in `data.image`, and
  `plugins/withWhisperNotifications.js` teaches `expo-notifications` to use it
  in the large-icon slot on every prebuild — do not remove that plugin, and do
  not add a `notification` block back to an Android push.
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
  APK. Since 1.0.2 the APK also carries `expo-updates`, so a release build *can*
  replace its JS bundle at launch — but only with a bundle published for the same
  runtime version and channel (§6d). The native code in the APK never changes;
* the **`.env`** — `EXPO_PUBLIC_*` values are inlined when the bundle is built, so
  the APK carries the values that were present at build time. Building without a
  `.env` produces the localhost fallback; `expo prebuild` warns loudly, and
  `WHISPER_REQUIRE_ENV=1` turns that warning into a failed build.

## 6b. Cloud build on expo.dev (EAS)

```bash
npx eas-cli login                       # the account that owns the project (`mike851`)
cd whisper-native
npx eas-cli build --platform android --profile production   # release APK, R8 on
npx eas-cli build --platform android --profile preview      # release APK, no shrinking
npx eas-cli build --platform android --profile play         # .aab, for Google Play
```

What EAS does with this repository: it uploads the files that are *not* ignored
(so `.easignore` keeps `android/`, `ios/`, `node_modules/`, logs and docs out),
runs `expo prebuild` itself on its own machine (JDK 17 + Android SDK 36 must be
available to build the generated project), and then `./gradlew assembleRelease`. Because the native project
is generated there from the same `app.json` and the same config plugin, the
cloud APK and a local `npm run apk` are the same app. Profiles `preview`,
`production` and `production-apk` all build an APK, set `WHISPER_REQUIRE_ENV=1`
and read the `production` environment variable set; `play` is the only profile
that builds the bundle Google Play wants.

### The one thing a cloud build needs that a local build gets for free

`.env` is gitignored **and** listed in `.easignore`, so it is not uploaded — a
cloud build takes its values only from the EAS environment named in the profile
(`eas.json` → `build.preview.environment` / `build.production.environment` /
`build.play.environment`).

#### If you already uploaded your `.env` on expo.dev, confirm three things

The upload succeeds either way; whether the values reach the APK depends on where
they landed. `npm run check:env` and the build itself now fail loudly rather than
letting a wrong value through, but these are the three checks:

1. **Environment.** `preview` and `production` in `eas.json` are set to
   `"environment": "production"`, so they only see variables in the **production**
   set. A variable uploaded to `development` or `preview` is invisible to them —
   `eas env:list --environment production` (or the environment badge in the
   dashboard) shows what a build will actually get. Easiest fix: recreate them in
   `production`, or tick all three environments when adding them in the dashboard.
2. **Visibility: `plaintext` or `sensitive` — never `secret`.** Variables with
   `secret` visibility cannot be read while the app config is resolved or while
   `EXPO_PUBLIC_*` values are inlined, and they cannot be pulled locally either.
   To a build they look exactly like a missing variable, which is why the plugin's
   error message names this possibility.
3. **Names must match character for character.** The app reads 22 `EXPO_PUBLIC_*`
   variables (`npm run check:env` lists them; the names are scanned from the source
   code, so the list cannot go stale). Three are required —
   `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`,
   `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` — and `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME`,
   `EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_SITE_URL` are strongly recommended.
   The rest (the fourteen `EXPO_PUBLIC_SOCIAL_*`, `EXPO_PUBLIC_SIGNUPS_OPEN`,
   `EXPO_PUBLIC_SIGNUPS_CLOSED`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`) have built-in
   defaults: the app works without them, but the APK only *matches your dev run*
   if both sides get the same values.

```bash
npm run check:env                          # what this shell/dotenv will build with
eas env:list --environment production      # what expo.dev will build with
eas env:pull --environment production      # write the cloud values into .env.local
```

`eas env:pull` is the quickest way to make the two identical: it writes the
plaintext/sensitive values to `.env.local`, which `npm run apk`, `expo start` and
the checker all read.

#### If you haven't uploaded them yet

They are the public values from `.env.example`:

```bash
npx eas-cli env:create --environment production --visibility plaintext \
  --name EXPO_PUBLIC_SUPABASE_URL --value "https://<project>.supabase.co"
npx eas-cli env:create --environment production --visibility plaintext \
  --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "<anon key>"
npx eas-cli env:create --environment production --visibility plaintext \
  --name EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY --value "pk_live_…"
npx eas-cli env:create --environment production --visibility plaintext \
  --name EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME --value "<cloud name>"
npx eas-cli env:create --environment production --visibility plaintext \
  --name EXPO_PUBLIC_API_BASE_URL --value "https://whisper-anonymous.vercel.app"
npx eas-cli env:list --environment production
```

`WHISPER_REQUIRE_ENV=1` in those two profiles means a build **fails loudly** with
the name of whatever is missing instead of producing an APK whose sign-in points
at `http://localhost:54321`. (Cloudinary has working defaults in `lib/uploads.ts`;
Supabase and Paystack do not.)


## 6c. Google Sign-In — native only

Android Google sign-in stays inside the app: the existing
`@react-native-google-signin/google-signin` package opens the native account
picker and the app exchanges its ID token with Supabase using
`signInWithIdToken`. There is no hosted OAuth fallback, external browser launch,
or native `auth-callback` route. Expo Go cannot load this native module; use a
Whisper development or release build.

The Android OAuth client is a required build input. The committed
`google-services.json` now contains it — package `com.whisper.app`, one
registered SHA-1 (`E2:E2:86:5B:…`), and the supplied Web client as
`client_type: 3` — so `npm run check:env` passes its Google preflight and
rejects a missing client, a wrong package, a non-SHA-1 hash, or a `webClientId`
that the file registers as an Android client instead of a Web client. Do not
bypass that check or add a browser fallback.

**The certificate is the part that still varies per build.** Google identifies a
native install by package + signing SHA-1, and this project uses different keys
depending on how it is built:

| Build | Key | SHA-1 |
| --- | --- | --- |
| `expo run:android` / `npm run apk` (local) | `android/app/debug.keystore` (Expo template) | `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25` for SDK 57 |
| EAS Build (`production`, `production-apk`, `play`) | the project's upload keystore (`eas credentials`) | `E2:E2:86:5B:F2:55:13:C0:1F:6A:BE:7B:AA:BF:85:D7:FA:4D:A6:A2` — **registered** in `google-services.json` |
| Google Play installs | Play App Signing certificate | Play Console → App integrity |

Only fingerprints registered in Firebase/Google Cloud are accepted by the
picker; any other build fails with `DEVELOPER_ERROR` (10) at the account
chooser. `npm run verify:apk -- <apk>` prints the APK's certificate SHA-1 and
SHA-256 and says whether `google-services.json` registers it — run it on the
exact APK you install, including an EAS download. To make that an assertion
rather than a lookup, pass the certificate you expect; for an EAS production
artifact:

```bash
npm run verify:apk -- <downloaded.apk> \
  --expect-sha1 E2:E2:86:5B:F2:55:13:C0:1F:6A:BE:7B:AA:BF:85:D7:FA:4D:A6:A2
```

The same applies to the Web client: an `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in the
EAS environment overrides the built-in default, so the prebuild validates it
(and fails when `WHISPER_REQUIRE_ENV=1`) instead of letting a stale value reach
a device.

### Required setup

1. In Google Cloud/Firebase, create Android OAuth clients for package
   `com.whisper.app` and every signing SHA-1 used by local debug, EAS/release,
   and Google Play App Signing. Add those fingerprints to the Firebase Android
   app and re-download `whisper-native/google-services.json`.
2. Keep the existing Web OAuth client ID as `webClientId` in the app. It must be
   from the same Google project as `google-services.json`; set
   `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in EAS if using a different value.
3. In Supabase → Authentication → Providers → Google, configure the Web client
   ID and secret, and add the Web ID first plus all Android client IDs to
   **Authorized Client IDs**. Leave **Skip nonce check** off for this Android
   picker unless an observed token proves it is needed; this app sends no nonce,
   and Supabase accepts the request when the ID token also has no nonce. Do not
   weaken nonce validation pre-emptively. Never put the Web client secret in
   the APK.
4. Run `npm run check:env`; it verifies the package, project, Android OAuth
   client, and SHA-1 format. Then rebuild the native app:

```bash
npm run android:clean
npm run android
```

For the detailed Google Cloud/Supabase steps and SHA-1 commands, see
[`docs/GOOGLE-SIGNIN-SETUP.md`](docs/GOOGLE-SIGNIN-SETUP.md).

### What is inside the APK, and what must never be

`EXPO_PUBLIC_*` values are **inlined into the JS bundle at build time** — that is
how Expo passes configuration to a native app, and it means the APK contains
them. An APK is a zip file; anyone can read them. That is fine for exactly the
values this app uses, because each one is a *public* credential:

| In the APK (by design) | Protects it |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | nothing secret — a URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` (`"role":"anon"`) | Row Level Security: every table has RLS with explicit policies (`supabase/migrations`), and sensitive RPCs are `service_role`-only |
| `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` (`pk_…`) | can only open a checkout; every credit is verified server-side by `/api/paystack/verify` with the secret key |
| `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME`, `…_UPLOAD_PRESET` | the signature for uploads comes from `/api/cloudinary/sign`; the unsigned preset is a public preset |

| Never in the APK | Where it lives |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | the Next.js deployment's environment (Vercel) |
| `PAYSTACK_SECRET_KEY` | same |
| `CLOUDINARY_API_SECRET` | same |
| Firebase server keys, webhook secrets, admin PINs | same |

Two guards enforce that, so this is not a promise, it is a check:

* **At build time** — `plugins/withWhisperAndroid.js` decodes
  `EXPO_PUBLIC_SUPABASE_ANON_KEY` and fails the prebuild if its `role` claim is
  `service_role`, and fails if `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` starts with
  `sk_`. A wrong value in `.env` or in the EAS variables stops the build rather
  than shipping.
* **After the build** — `npm run verify:apk -- <apk>` inflates
  `assets/index.android.bundle` and reports what it finds:

  ```
  ✔ Supabase key in the bundle has role "anon" — the public key, as expected
  ```

  It exits 1 if the bundle contains a `service_role` key, a `sk_live_`/`sk_test_`
  Paystack key, or a packaged `.env` file, and prints what to do about it.

Nothing else in the native app reads a server-side variable: `grep -r
'process\.env\.SUPABASE_SERVICE_ROLE_KEY\|process\.env\.PAYSTACK_SECRET_KEY\|process\.env\.CLOUDINARY_API_SECRET' whisper-native/`
finds nothing (there is a test for it), and the whole-repo scan only finds those
names inside `app/api/**` in the web app, where they belong.

### Installing a cloud APK

EAS signs with the project's Android keystore, which is a different key from the
debug keystore used by `npm run apk`. Android refuses to replace one with the
other, so remove the old app first:

```bash
adb uninstall com.whisper.app
```

## 6d. Over-the-air updates (OTA)

Since **1.0.2** the app ships `expo-updates`: JavaScript changes go out as a
bundle download instead of a new APK. That is what lets a UI change (the coins
header, a feed fix, a copy edit) reach phones without Play review or a reinstall.

```bash
cd whisper-native
npm run check:ota                            # config must agree before publishing
npx eas-cli login                            # the account that owns the project (mike851)
npm run ota -- --message "Coins: header only"    # eas update --channel production
npm run ota:list                             # what is live on the channel
npm run ota:rollback                         # back to the previous bundle
```

**The rules that make it work, and the ways it silently does not:**

* **A binary must already contain `expo-updates`.** No installed build from
  before 1.0.2 can be updated this way — OTA changes JS only, never the native
  shell. One new build is the price of entry.
* **The runtime version must match.** `app.json → runtimeVersion: { policy:
  "appVersion" }` means the runtime is `expo.version` — today **1.0.2**. An
  update is served only to binaries that report the same value. Bumping
  `version` therefore starts a *new* runtime and strands every installed build
  until they install the new one: bump it for a native change, not for a copy
  edit.
* **The channel must match.** A build subscribes to the channel written in its
  `expo-channel-name` request header — `app.json` for a local `npm run apk`,
  `eas.json → build.<profile>.channel` for an EAS build. Both are `production`,
  and `npm run check:ota` fails if they ever disagree.
* **Two launches — and the app now says so.** `fallbackToCacheTimeout` is `0`,
  so the app never blocks on the network at startup: the first launch after
  publishing *downloads* the bundle, the next one *runs* it. That silence used
  to cost a whole debugging session ("I published the fix and nothing
  changed"). Now `components/UpdateReadyPrompt.tsx` checks for an update a few
  seconds after the app settles, downloads it, and shows one small card —
  *Update ready · Restart* — whose button is `Updates.reloadAsync()`, the same
  application a cold start would do. **Settings → About → Bundle** names the
  bundle in use (`embedded`, or `ota <short id>`), which is the fastest way to
  answer "did my update land?" from the phone itself. Raising
  `fallbackToCacheTimeout` to a few thousand milliseconds would instead make
  the first launch wait for the update — deliberately not what this ships.
* **JS only.** A new native module, a permission, a config plugin change, an
  icon, or anything in `app.json` that prebuild consumes needs a real build
  (`npm run apk`, or `eas build`) — and usually a `version` bump.
* **`android/` stays generated.** OTA does not touch it, and a published bundle
  must come from the same `app.json` the binary was built with; publishing from
  a dirty tree is how an update ends up referencing a native module the binary
  does not have.

## 7. Commands

```bash
# Release APK, verified (JDK 17 + Android SDK 36 required)
npm run apk

# Re-verify an APK you already have — ABIs, minSdk, bundle, signature, category
# sizes, and 16 KB page alignment of every uncompressed .so
npm run verify:apk -- android/app/build/outputs/apk/release/app-release.apk

# Native project only (no Gradle): after changing app.json or native deps
npm run android:clean          # expo prebuild --platform android --clean

# Development client on a connected phone
npm run android                # expo run:android (prebuilds if needed)
npx expo start --dev-client

# Cloud build on expo.dev, no Android SDK on your machine (see §6b first:
# set the EXPO_PUBLIC_* values with `eas env:create` or the build fails on purpose)
npx eas-cli build --platform android --profile preview       # release APK, no shrinking
npx eas-cli build --platform android --profile production    # release APK, R8 on (the default profile)
npx eas-cli build --platform android --profile production-apk # same, one APK per ABI
npx eas-cli build --platform android --profile play          # .aab for Google Play

# Emulator (x86_64) — ARM-only APKs will not install there
WHISPER_ABIS=arm64-v8a,armeabi-v7a,x86_64 npm run android:clean
npm run android

# Over-the-air: ship JS changes to installed 1.0.2+ builds (see §6d)
npm run check:ota                                  # refuses to publish on a config mismatch
npm run ota -- --message "what changed"            # eas update --channel production
npm run ota:list                                   # bundles live on the channel
npm run ota:rollback                               # undo the last publish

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
6. **R8 is a profile, not a default.** `WHISPER_R8=1` is set by `production` and
   `production-apk` only. If a device pass finds a stripped class that a native
   module reached by reflection, add a *targeted* `-keep` for that module in
   `plugins/withWhisperAndroid.js` — never `-keep class ** { *; }`, which would
   make the shrinking pointless and hide the next failure. The package-scoped
   `res/raw/com_whisper_app_keep.xml` keeps the resources the JS resolves by
   name without colliding with Metro's generated `res/raw/keep.xml`.
7. **Anything that talks to the store is the `play` profile.** It is the
   only one that builds an `.aab`, the only one that stops compressing the native
   libraries, and therefore the only one whose 16 KB alignment matters. A build
   with no `--profile` lands on `production`, which is an installable APK — Play
   submission is always explicit (`eas build -p android --profile play`,
   `eas submit -p android --profile play`). If the
   Play console complains about page sizes, run `npm run verify:apk` on the APK
   extracted from the AAB (`bundletool build-apks`) before touching Gradle.
8. **Bump the native renderer revision in one place.** `plugins/notificationRendererVersion.js`
   is the single source of truth for the `whisper-android-notifications-*` marker.
   The prebuild plugins, push-health UI, `verify-apk.mjs` and APK test fixtures all
   read it. Hardcoding a new revision in only one place lets EAS build an APK whose
   DEX still carries the old marker, and the success hook correctly rejects it as
   a stale native build.
