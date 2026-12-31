/**
 * THE APP-LINK PATH SETS — SINGLE SOURCE OF TRUTH.
 *
 * Read by: the web AASA/assetlinks generator (lib/appLinks.ts via
 * shared/appLinkRouting.ts), the Expo Android prebuild plugin
 * (whisper-native/plugins/appLinkFilters.js, plain require), the smart
 * banner and both deep-link handlers. The Capacitor AndroidManifest and
 * iOS entitlements are static text that cannot import this file; guard
 * tests pin them to exactly this set.
 *
 * Plain CommonJS on purpose: the Expo config plugin runs in Node at
 * prebuild time with no transpiler, and a JSON import would need an
 * import attribute that Metro/Node disagree on.
 */
module.exports = {
  "aasaExcludedPaths": [
    "/api/*",
    "/.well-known/*",
    "/login",
    "/login/*",
    "/signup",
    "/signup/*",
    "/change-password",
    "/complete-profile",
    "/coins",
    "/coins/*",
    "/premium",
    "/premium/*",
    "/admin",
    "/admin/*",
    "/a-d-m-i-n",
    "/a-d-m-i-n/*"
  ],
  "bannerExactPaths": [
    "/public-feed"
  ],
  "bannerPathPrefixes": [
    "/u/",
    "/post/",
    "/people/"
  ],
  "bannerSuppressedPathPrefixes": [
    "/api/",
    "/.well-known/",
    "/login",
    "/signup",
    "/change-password",
    "/complete-profile",
    "/coins",
    "/premium",
    "/admin",
    "/a-d-m-i-n"
  ],
  "claimedPathPrefixes": [
    "/post/",
    "/chat/",
    "/call/"
  ],
  "host": "whi-sper.me",
  "legacyCapacitorExactPaths": [
    "/public-feed",
    "/notifications"
  ],
  "legacyCapacitorPathPrefixes": [
    "/u/"
  ],
  "packageName": "com.whisper.app"
};
