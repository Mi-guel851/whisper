# App links (X-style) — claimed set, smart banner, operator steps

## The rule

Only shared content with a real native screen is claimed by the OS:

| Path | Tapped in mobile browser (app installed) | No app |
|---|---|---|
| `/post/<id>` | Opens app (post) | Web post page |
| `/chat/<id>` | Opens app (conversation) | Web chat |
| `/call/<id>` | Opens app (call surface) | Web call page |
| `/u/<name>` | **Stays web** + "Open in app" banner | Web + banner |
| `/public-feed` | **Stays web** + banner | Web + banner |
| `/people/<id>` | **Stays web** + banner | Web + banner |
| `/notifications`, everything else | Stays web | Web |

Single source: `shared/appLinks.js`. The Expo prebuild plugin
(`whisper-native/plugins/appLinkFilters.js`), the web AASA/assetlinks
generator (`lib/appLinks.ts`) and all routing/banner logic
(`shared/appLinkRouting.ts`) read it. The Capacitor `AndroidManifest.xml`
and iOS entitlements are static text pinned to the same set by
`tests/app-links.test.mjs` + `whisper-native/tests/app-links.test.mjs`.

**Trade-off:** on Android a verified App Link also intercepts a browser
full-page navigation (typed/pasted URL, plain `window.location`, non-SPA
anchor) to a claimed path — the reader lands in the app. Inherent to
verified links (X accepts the same). Mitigations: claimed set is only the
three prefixes, and web in-app navigation to claimed paths uses the SPA
router (guard test scans for plain full-nav).

## Operator steps (nothing here is invented in code)

1. **Android fingerprints** — `ANDROID_APP_LINK_SHA256` (Vercel, Production),
   comma-separated SHA-256 of **every** signing certificate that claims
   these links: Expo/EAS keystore, Capacitor shell keystore, and the Play
   App Signing certificate if Play re-signs. Both binaries share package
   `com.whisper.app`, so one assetlinks statement carries all fingerprints.
   Get each via `eas credentials --platform android`,
   `keytool -list -v -keystore … | grep SHA256`, or
   `apksigner verify --print-certs app.apk`. Until set, assetlinks is `[]`
   and links stay on the web.
2. **Apple Team ID** — `APPLE_TEAM_ID` (10 chars, Apple Developer →
   Membership). Until set, the AASA route answers **404** and iOS universal
   links are off (links stay web). Also enable the Associated Domains
   capability for the App ID; both binaries declare `applinks:whi-sper.me`
   (Expo `app.json`, Capacitor `ios/App/App/App.entitlements`).
3. **Store URLs** (smart-banner fallback + metadata, all optional):
   `NEXT_PUBLIC_PLAY_STORE_URL`, `NEXT_PUBLIC_APP_STORE_URL`,
   `NEXT_PUBLIC_APPLE_APP_ID` (numeric; enables the `apple-itunes-app`
   meta). Unset = banner falls back to staying on the web, no meta tag,
   no manifest `related_applications`.
4. **New binaries required for manifest changes:** the narrowed claim only
   takes effect in a **new Expo build and a new Capacitor APK/IPA** —
   OTA/web deploys cannot change intent filters or entitlements.
   Already-installed Capacitor shells still claim `/u/`, `/public-feed`,
   `/notifications`; the web `AppUrlHandler` routes those https URLs
   safely in the shell, so they degrade gracefully until replaced.
   Set fingerprints/Team ID **before** publishing the new builds so
   verification succeeds on first launch.

## Device checks

- Android (app installed, verified): tap `https://whi-sper.me/post/<id>`,
  `/chat/<id>`, `/call/<id>` from another app → app opens on that screen,
  query params intact. Tap `/u/<name>` and `/public-feed` in Chrome →
  stays web, banner shows; "Open app" opens the app on that surface;
  dismiss → no banner for 7 days. Uninstall app → claimed links open web;
  banner button stays web (or store, if configured).
- iOS: same matrix once `APPLE_TEAM_ID` is set and a build with the
  entitlement is installed (allow Apple's CDN up to a day to pick up AASA).
- In-app: tap a whi-sper.me link inside a native chat/feed → routes
  internally, never bounces to the browser.
- Paystack hosted checkout return page: "Return to Whisper" (Expo) and
  "older app" link (Capacitor) both land on the wallet; website link works.
- Both themes (dark + mono): banner text/button AA, nothing invisible.
