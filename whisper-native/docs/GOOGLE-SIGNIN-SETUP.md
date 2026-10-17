# Native Google Sign-In setup (Android)

Whisper's Android sign-in stays inside the native app:

1. `@react-native-google-signin/google-signin` presents the Google account picker.
2. The app passes the returned ID token to `supabase.auth.signInWithIdToken({ provider: "google", token })`.
3. Supabase creates and persists the app session. There is no hosted OAuth fallback, browser launch, or `whisper://auth-callback` route.

The package, Expo config plugin, and Web client ID are wired in `package.json`, `app.json`, and `lib/googleAuth.ts`. `google-services.json` contains an Android OAuth client for `com.whisper.app` and the supplied Web client as a `client_type: 3` entry, so `npm run check:env` passes its Google preflight. **The remaining variable is the certificate of the build you install:** Google binds the native picker to the package name plus the APK's signing SHA-1, and each key you build with must be registered.

### Which certificate each build carries

| Build | Signing key | SHA-1 |
| --- | --- | --- |
| **EAS `production` / `production-apk` / `play`** | EAS project upload key | `E2:E2:86:5B:F2:55:13:C0:1F:6A:BE:7B:AA:BF:85:D7:FA:4D:A6:A2` (SHA-256 `01:DA:89:22:74:3F:20:B8:B5:B5:66:B3:D6:ED:32:A1:8A:7B:89:7B:93:77:A1:B4:92:95:71:EE:49:6E:9F:AE`) — **registered** in the committed `google-services.json` |
| `expo run:android` / `npm run apk` (local prebuild) | Expo SDK 57 template `android/app/debug.keystore` | `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25` — **not registered**; a local build fails the picker until this SHA-1 is added, or until local builds are signed with a registered key |
| Play installs | Play App Signing key | Play Console → Setup → App integrity (register it if Play re-signs) |

The EAS fingerprint was verified against the credentials output and matches the `certificate_hash` of the Android OAuth client in `google-services.json` exactly, so an **EAS production APK needs no further Firebase change**. A local sideload does — do not treat a successful EAS build as proof that a locally built APK will sign in, or the reverse.

This uses the package's **Original Google Sign-In API** (`@react-native-google-signin/google-signin` 16.1.5). The SDK 55 migration introduced this compatible package, and SDK 57 retains the native in-app picker, direct Supabase ID-token exchange, and no-browser-fallback behavior; it also supplies the package's New Architecture codegen module. This is still not the newer Android Credential Manager / Universal Sign-In API. Credential Manager would require a separate API/package migration; it is not necessary to keep this flow in-app and was not silently substituted here. See the [package's Original API reference](https://react-native-google-signin.github.io/docs/original) and [Universal API documentation](https://react-native-google-signin.github.io/docs/one-tap).

## 1. Google Cloud / Firebase

Use the Google project that owns the existing Web OAuth client and `google-services.json` (`project_number: 843868218772`). The Android application ID is `com.whisper.app` (`app.json` → `expo.android.package`). Do not create a second Web client just for Android unless the existing one has actually been rotated.

1. In **Google Auth Platform → Branding / Audience / Data Access**, finish the consent screen and allow the `openid`, email, and profile scopes. Add test accounts if the app is still in Testing.
2. In **Google Auth Platform → Clients**, keep the existing **Web application** OAuth client. Its client ID is the `webClientId` configured in `lib/googleAuth.ts` (or `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`). Keep its Supabase callback URI for the website's browser OAuth flow; the native Android app does not use that redirect.
3. Register every Android signing certificate for package `com.whisper.app`. Google requires a separate Android OAuth client for each package/SHA-1 pair, so collect and register all of these that apply:
   - **Local/sideloaded builds (`expo run:android`, `npm run apk`):** Expo's prebuild template puts the debug keystore at `android/app/debug.keystore` — **not** `~/.android/debug.keystore` — and the generated `app/build.gradle` signs release builds with that same key. After prebuild, run `keytool -list -v -keystore android/app/debug.keystore -alias androiddebugkey -storepass android -keypass android`. Expo SDK 57's template key is `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25`; it is shared by every project generated from that template, so treat it as a test key, not a secret and not a Play key. The one fingerprint registered in the current `google-services.json` is `E2:E2:86:5B:…` — the **EAS production** key, not this template key — so a fresh local build will fail the picker until `5E:8F:…` (or the fingerprint of whatever key signs your build) is added.
   - **Release/EAS:** use `eas credentials --platform android` to inspect/download the signing keystore, then run `keytool -list -v -keystore <keystore-file> -alias <key-alias>`.
   - **Google Play:** Play Console → **Setup → App integrity → App signing key certificate**. Register its SHA-1 too; Play re-signs store installs with this certificate.
4. In Firebase Console → **Project settings → Your apps → Android app**, add those SHA-1 fingerprints, then download the updated `google-services.json`. It must contain `client[].oauth_client[]` entries with `client_type: 1`, package `com.whisper.app`, and a 40-hex-character `certificate_hash`. Replace `whisper-native/google-services.json` (the file referenced by `app.json`).
5. Keep the Web client ID and all Android client IDs in the same Google Cloud project. `npm run check:env` compares the Web client project number to `google-services.json`, rejects missing/wrong package or SHA-1 entries, and rejects a `webClientId` that the file registers as an Android client (`client_type: 1`) instead of a Web client (`client_type: 3`).
6. **Check the APK you actually built.** `npm run apk` ends by running `scripts/verify-apk.mjs`, which prints `Signing certificate SHA-1` / `SHA-256` and states whether that fingerprint is registered in `google-services.json`. For an APK built elsewhere (EAS, Play, an older download), run the same verifier against that exact file — and assert the expected certificate so a mis-signed artifact cannot pass silently:
   ```bash
   npm run verify:apk -- /path/to/app-release.apk \
     --expect-sha1 E2:E2:86:5B:F2:55:13:C0:1F:6A:BE:7B:AA:BF:85:D7:FA:4D:A6:A2
   ```
   A `Google Sign-In: … DEVELOPER_ERROR (10)` warning means that certificate is unregistered: register its SHA-1, re-download `google-services.json`, and rebuild. A correct client id in the source code does not prove the installed certificate matches.
7. **Confirm the EAS production environment supplies the same Web client.** `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is inlined into the bundle, and an EAS variable overrides the built-in default:
   ```bash
   eas env:list --environment production          # expect the supplied Web client, or no value at all
   ```
   A stale value (the retired project `226343458064`, or an Android client id) used to be invisible until a device failed with `DEVELOPER_ERROR`. It is now a **build failure**: the prebuild every EAS build runs validates `webClientId` against `google-services.json` (same rules as `npm run check:env`, from `scripts/google-oauth-config.cjs`), and every installable EAS profile sets `WHISPER_REQUIRE_ENV=1`.

Run the local preflight after updating the Firebase file:

```bash
cd whisper-native
npm run check:env
```

## 2. Supabase Auth

In the Supabase project paired with the Web client:

1. Open **Authentication → Sign In / Providers → Google** and enable Google.
2. Set **Client ID (for OAuth)** to the Web client ID — `843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com` — and **Client Secret (for OAuth)** to that Web client's secret. Store the secret only in Supabase; never add it to the app or an `EXPO_PUBLIC_*` variable.
3. **Authorized Client IDs:** the app requests its ID token with `webClientId`, so the token's `aud` is always the Web client above, and that is the id Supabase must accept. Put it in the list (first, for readability). The Android client ids (`843868218772-6ale91nq9vju53khfr8gs10h1rggivqt…` and any added for other fingerprints) are only needed if a token is ever requested *for* those audiences; listing them is harmless but is not what makes this flow work.
4. **Leave “Skip nonce check” off** for this Android setup unless you have reproduced a nonce mismatch and verified that the installed Google API produces a nonce the app cannot pass through. `@react-native-google-signin/google-signin` 16.1.5's Original Android picker has no caller-supplied nonce parameter, and this implementation sends no nonce to Supabase. Supabase's ID-token endpoint accepts the request when both the token and request omit a nonce; enabling the skip setting unnecessarily weakens nonce validation. (Supabase documents skipping nonce checks separately for some native iOS flows.)
5. Save. No `whisper://auth-callback` redirect needs to be added for native Android Google sign-in. Keep the Supabase callback URI on the Google Web OAuth client if the website uses browser OAuth.

## iOS note

The Android setup above does not configure iOS. The native-only code has no browser fallback on iOS either, so if iOS is shipped, verify that `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` is set to an iOS OAuth client, that the reversed `iosUrlScheme` in `app.json` matches that client, and that Supabase **Authorized Client IDs** contains the Web and iOS client IDs. Rebuild the iOS app after changes. `npm run check:env` currently validates Android only; it does not verify the iOS client or URL scheme. Follow Supabase's platform-specific nonce guidance before changing **Skip nonce check** for iOS.

## 3. Rebuild and verify on Android

Google's package is native code; Expo Go cannot test it. Rebuild/install after updating OAuth fingerprints or the Firebase file:

```bash
cd whisper-native
npm run android:clean
npm run android
```

For a sideloadable release APK, use `npm run apk` after `npm run check:env` succeeds. For EAS, make sure `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is set to the same Web client for the build environment, then build the intended profile.

The APK command ends with `npm run verify:apk`, whose `Signing certificate SHA-1` / `Google Sign-In` lines must say the fingerprint is registered for `com.whisper.app` before the picker is worth testing. An APK signed by an unregistered key fails with `DEVELOPER_ERROR` (10) regardless of the client ids.

On a physical Android phone with Google Play Services, verify both light and dark themes:

- Tapping **Continue with Google** opens the Google account chooser over Whisper; it does not open Chrome or another browser.
- Selecting an account returns to Whisper and routes to Feed or Complete Profile based on profile state.
- Backing out of the chooser produces no error toast, and a second attempt works.
- A duplicate tap/in-progress response does not start a second picker; the button spinner always clears after completion or failure.
- A device without up-to-date Play Services shows the update/error guidance without a crash or browser launch.
- Confirm the user appears in Supabase `auth.users` with Google as the provider.

If Google returns `DEVELOPER_ERROR`, run `npm run verify:apk -- <the exact installed APK>` first: it reports the certificate SHA-1 and whether `google-services.json` registers it. If it does not, add that fingerprint for `com.whisper.app` in Google Cloud/Firebase, re-download `google-services.json`, and rebuild. If the fingerprint matches, check the package name, that the installed binary is the one just built (not an older copy signed by another key), and that the Web client is the `client_type: 3` entry. If Supabase reports a nonce mismatch, do not turn on **Skip nonce check** as a generic fix: first check the installed library/API and verify whether the ID token actually has a `nonce` claim (never log or share the token). Keep nonce checks enabled unless the observed native flow truly cannot supply a matching nonce and the security tradeoff is understood.
