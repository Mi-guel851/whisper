# Native Google Sign-In setup (Android)

Whisper's Android sign-in stays inside the native app:

1. `@react-native-google-signin/google-signin` presents the Google account picker.
2. The app passes the returned ID token to `supabase.auth.signInWithIdToken({ provider: "google", token })`.
3. Supabase creates and persists the app session. There is no hosted OAuth fallback, browser launch, or `whisper://auth-callback` route.

The package, Expo config plugin, and Web client ID are already wired in `package.json`, `app.json`, and `lib/googleAuth.ts`. The project currently needs an Android OAuth client in `google-services.json`; `npm run check:env` now blocks Android builds until it is present and matches the package and signing certificate.

This uses the package's **Original Google Sign-In API** (`@react-native-google-signin/google-signin` 16.1.5). The SDK 55 migration introduced this compatible package, and SDK 57 retains the native in-app picker, direct Supabase ID-token exchange, and no-browser-fallback behavior; it also supplies the package's New Architecture codegen module. This is still not the newer Android Credential Manager / Universal Sign-In API. Credential Manager would require a separate API/package migration; it is not necessary to keep this flow in-app and was not silently substituted here. See the [package's Original API reference](https://react-native-google-signin.github.io/docs/original) and [Universal API documentation](https://react-native-google-signin.github.io/docs/one-tap).

## 1. Google Cloud / Firebase

Use the Google project that owns the existing Web OAuth client and `google-services.json` (`project_number: 843868218772`). The Android application ID is `com.whisper.app` (`app.json` → `expo.android.package`). Do not create a second Web client just for Android unless the existing one has actually been rotated.

1. In **Google Auth Platform → Branding / Audience / Data Access**, finish the consent screen and allow the `openid`, email, and profile scopes. Add test accounts if the app is still in Testing.
2. In **Google Auth Platform → Clients**, keep the existing **Web application** OAuth client. Its client ID is the `webClientId` configured in `lib/googleAuth.ts` (or `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`). Keep its Supabase callback URI for the website's browser OAuth flow; the native Android app does not use that redirect.
3. Register every Android signing certificate for package `com.whisper.app`. Google requires a separate Android OAuth client for each package/SHA-1 pair, so collect and register all of these that apply:
   - **Local debug:** after Android prebuild, use `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android` (Windows debug keystore is under `%USERPROFILE%\\.android\\debug.keystore`).
   - **Release/EAS:** use `eas credentials --platform android` to inspect/download the signing keystore, then run `keytool -list -v -keystore <keystore-file> -alias <key-alias>`.
   - **Google Play:** Play Console → **Setup → App integrity → App signing key certificate**. Register its SHA-1 too; Play re-signs store installs with this certificate.
4. In Firebase Console → **Project settings → Your apps → Android app**, add those SHA-1 fingerprints, then download the updated `google-services.json`. It must contain `client[].oauth_client[]` entries with `client_type: 1`, package `com.whisper.app`, and a 40-hex-character `certificate_hash`. Replace `whisper-native/google-services.json` (the file referenced by `app.json`).
5. Keep the Web client ID and all Android client IDs in the same Google Cloud project. `npm run check:env` compares the Web client project number to `google-services.json` and rejects missing/wrong package or SHA-1 entries.

Run the local preflight after updating the Firebase file:

```bash
cd whisper-native
npm run check:env
```

## 2. Supabase Auth

In the Supabase project paired with the Web client:

1. Open **Authentication → Sign In / Providers → Google** and enable Google.
2. Set **Client ID (for OAuth)** to the Web client ID and **Client Secret (for OAuth)** to that Web client's secret. Store the secret only in Supabase; never add it to the app or an `EXPO_PUBLIC_*` variable.
3. Put the Web client ID first in **Authorized Client IDs**, followed by the Android client ID(s), comma-separated. Include every Android OAuth client registered for debug, EAS/release, and Play signing.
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

On a physical Android phone with Google Play Services, verify both light and dark themes:

- Tapping **Continue with Google** opens the Google account chooser over Whisper; it does not open Chrome or another browser.
- Selecting an account returns to Whisper and routes to Feed or Complete Profile based on profile state.
- Backing out of the chooser produces no error toast, and a second attempt works.
- A duplicate tap/in-progress response does not start a second picker; the button spinner always clears after completion or failure.
- A device without up-to-date Play Services shows the update/error guidance without a crash or browser launch.
- Confirm the user appears in Supabase `auth.users` with Google as the provider.

If Google returns `DEVELOPER_ERROR`, first confirm the installed build's package name and signing SHA-1 in Google Cloud/Firebase, then re-download `google-services.json` and rebuild. If Supabase reports a nonce mismatch, do not turn on **Skip nonce check** as a generic fix: first check the installed library/API and verify whether the ID token actually has a `nonce` claim (never log or share the token). Keep nonce checks enabled unless the observed native flow truly cannot supply a matching nonce and the security tradeoff is understood.
