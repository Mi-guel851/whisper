/**
 * APP LINKS — one claimed set everywhere, X-style.
 *
 * Pins: shared/appLinks.js is the single source; Expo plugin, Capacitor
 * manifest, AASA components and the routing/banner logic all declare
 * exactly /post/ /chat/ /call/; exclusions; routing table incl. query
 * preservation; banner logic; Paystack both-scheme return; no plain
 * full-page navigation to claimed paths in web code.
 *
 * Run: node --experimental-strip-types tests/app-links.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const shared = require("../shared/appLinks.js");
const routing = await import("../shared/appLinkRouting.ts");
const {
  CLAIMED_PATH_PREFIXES,
  nativeRouteForWhisperUrl,
  capacitorRouteForHttpsUrl,
  shouldShowOpenInAppBanner,
  bannerDeepLink,
  isClaimedAppLinkPath,
} = routing;

const UUID = "123e4567-e89b-12d3-a456-426614174000";

/* --- The claimed set --- */
assert.deepEqual(shared.claimedPathPrefixes, ["/post/", "/chat/", "/call/"]);
assert.deepEqual([...CLAIMED_PATH_PREFIXES], shared.claimedPathPrefixes);
assert.equal(shared.host, "whi-sper.me");
assert.equal(shared.packageName, "com.whisper.app");
for (const unclaimed of ["/u/name", "/public-feed", "/notifications", "/people/x", "/coins", "/login"]) {
  assert.equal(isClaimedAppLinkPath(unclaimed), false, `${unclaimed} stays on the web`);
}

/* Host mirror cannot drift from publicOrigins. */
const origins = require("../shared/publicOrigins.ts");
assert.equal(shared.host, origins.CANONICAL_PUBLIC_HOST);

/* --- Expo plugin declares exactly the shared set --- */
const { APP_LINK_HOST, APP_LINK_PATHS, appLinkFilter } = require("../whisper-native/plugins/appLinkFilters.js");
assert.equal(APP_LINK_HOST, shared.host);
assert.deepEqual(APP_LINK_PATHS.map((e) => e.value), shared.claimedPathPrefixes);
assert.ok(APP_LINK_PATHS.every((e) => !e.exact));
const filter = appLinkFilter();
assert.equal(filter.$["android:autoVerify"], "true");
assert.deepEqual(
  filter.data.map((d) => d.$["android:pathPrefix"]),
  shared.claimedPathPrefixes
);
assert.ok(filter.data.every((d) => d.$["android:host"] === shared.host && d.$["android:scheme"] === "https"));

/* --- Capacitor manifest declares exactly the shared set --- */
const manifest = read("android/app/src/main/AndroidManifest.xml");
const autoVerify = manifest.match(/<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/);
assert.ok(autoVerify, "Capacitor autoVerify filter exists");
const capPaths = [...autoVerify[1].matchAll(/android:path(?:Prefix)?="([^"]+)"/g)].map((m) => m[1]);
assert.deepEqual(capPaths.sort(), [...shared.claimedPathPrefixes].sort(), "Capacitor == Expo == shared");
for (const dropped of ["/u/", "/public-feed", "/notifications"]) {
  assert.ok(!capPaths.includes(dropped), `${dropped} no longer claimed by Capacitor`);
}
assert.match(manifest, /android:scheme="whisperapp"/, "custom scheme preserved");

/* --- AASA: modern components, exclusions first, same claimed set --- */
const appLinksLib = read("lib/appLinks.ts");
assert.match(appLinksLib, /components:/, "modern components format");
assert.doesNotMatch(appLinksLib, /paths: \[\.\.\.APP_LINK_PATHS\]/, "legacy paths format gone");
assert.match(appLinksLib, /CLAIMED_AASA_PATHS/, "AASA claimed set comes from shared source");
assert.match(appLinksLib, /AASA_EXCLUDED_PATHS/, "AASA exclusions come from shared source");
for (const excluded of ["/api/*", "/.well-known/*", "/login", "/coins", "/premium", "/admin/*"]) {
  assert.ok(shared.aasaExcludedPaths.includes(excluded), `AASA excludes ${excluded}`);
}
assert.deepEqual([...routing.CLAIMED_AASA_PATHS], ["/post/*", "/chat/*", "/call/*"]);
assert.match(appLinksLib, /parseAndroidFingerprints/, "multi-fingerprint assetlinks");
assert.match(appLinksLib, /split\(","\)/, "comma-separated fingerprints");

/* Capacitor iOS shell: entitlements + URL scheme wired. */
assert.match(read("ios/App/App/App.entitlements"), /applinks:whi-sper\.me/);
assert.match(read("ios/App/App/Info.plist"), /<string>whisperapp<\/string>/);
assert.match(read("ios/App/App.xcodeproj/project.pbxproj"), /CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/);
const expo = JSON.parse(read("whisper-native/app.json")).expo;
assert.deepEqual(expo.ios.associatedDomains, ["applinks:whi-sper.me"]);
assert.equal(expo.scheme, "whisper");

/* --- Native routing table (query preserved, sensitive stripped) --- */
assert.equal(
  nativeRouteForWhisperUrl(`https://whi-sper.me/post/${UUID}?ref=share`),
  `/whisper-detail?ref=share&postId=${UUID}`
);
assert.equal(
  nativeRouteForWhisperUrl(`https://whi-sper.me/chat/${UUID}?reply=true`),
  `/conversation?reply=true&conversationId=${UUID}`
);
assert.equal(
  nativeRouteForWhisperUrl(`https://whi-sper.me/call/${UUID}?answer=true&callId=${UUID}`),
  `/call?answer=true&callId=${UUID}&conversationId=${UUID}`
);
assert.equal(nativeRouteForWhisperUrl("https://whi-sper.me/u/Some.Name"), "/u?username=some.name");
assert.equal(nativeRouteForWhisperUrl(`https://whi-sper.me/people/${UUID}`), `/u?userId=${UUID}`);
assert.equal(nativeRouteForWhisperUrl("https://whi-sper.me/public-feed?post=x"), "/public-feed?post=x");
assert.equal(nativeRouteForWhisperUrl("https://www.whi-sper.me/u/abc"), "/u?username=abc");
assert.equal(nativeRouteForWhisperUrl("https://whisper-anonymous.vercel.app/u/abc"), "/u?username=abc");
/* Refusals: foreign host, malformed id, unknown surface, custom scheme. */
assert.equal(nativeRouteForWhisperUrl(`https://evil.example/post/${UUID}`), null);
assert.equal(nativeRouteForWhisperUrl("https://whi-sper.me/post/not-a-uuid"), null);
assert.equal(nativeRouteForWhisperUrl("https://whi-sper.me/login"), null);
assert.equal(nativeRouteForWhisperUrl("whisper://post/" + UUID), null);
assert.ok(
  !nativeRouteForWhisperUrl(`https://whi-sper.me/post/${UUID}?access_token=s&code=c`).includes("access_token"),
  "sensitive params never carried into app routes"
);

/* --- Capacitor https allowlist (incl. legacy-claimed rescue) --- */
assert.equal(capacitorRouteForHttpsUrl(`https://whi-sper.me/post/${UUID}?ref=x`), `/post/${UUID}?ref=x`);
assert.equal(capacitorRouteForHttpsUrl(`https://whi-sper.me/chat/${UUID}`), `/chat/${UUID}`);
assert.equal(capacitorRouteForHttpsUrl("https://whi-sper.me/u/some.name"), "/u/some.name");
assert.equal(capacitorRouteForHttpsUrl("https://whi-sper.me/public-feed?post=x"), "/public-feed?post=x");
assert.equal(capacitorRouteForHttpsUrl("https://whi-sper.me/notifications"), "/notifications");
assert.equal(capacitorRouteForHttpsUrl("https://whi-sper.me/login"), null);
assert.equal(capacitorRouteForHttpsUrl("https://whi-sper.me/api/paystack/return"), null);
assert.equal(capacitorRouteForHttpsUrl(`https://evil.example/post/${UUID}`), null);
const handler = read("components/AppUrlHandler.tsx");
assert.match(handler, /capacitorRouteForHttpsUrl/, "shell handler routes https");
assert.match(handler, /case "coins":[\s\S]{0,120}return "\/coins";/, "whisperapp://coins -> /coins");

/* LinkifiedText routes internally. */
const linkified = read("whisper-native/components/LinkifiedText.tsx");
assert.match(linkified, /nativeRouteForWhisperUrl/);
assert.match(linkified, /Linking\.openURL/, "external links still leave");

/* --- Smart banner logic --- */
const androidUA = "Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/120 Mobile";
const iosUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/605";
const desktopUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605";
const base = { userAgent: androidUA, isNativeShell: false, dismissedAt: null, now: 1_000_000_000 };
for (const p of ["/u/name", "/post/" + UUID, "/people/" + UUID, "/public-feed"]) {
  assert.equal(shouldShowOpenInAppBanner({ ...base, pathname: p }), true, `banner on ${p}`);
}
for (const p of ["/", "/login", "/signup", "/coins", "/premium", "/admin", "/a-d-m-i-n/x", "/chat/" + UUID, "/dashboard"]) {
  assert.equal(shouldShowOpenInAppBanner({ ...base, pathname: p }), false, `no banner on ${p}`);
}
assert.equal(shouldShowOpenInAppBanner({ ...base, pathname: "/u/name", userAgent: desktopUA }), false, "no desktop banner");
assert.equal(shouldShowOpenInAppBanner({ ...base, pathname: "/u/name", userAgent: iosUA }), true, "iOS banner");
assert.equal(shouldShowOpenInAppBanner({ ...base, pathname: "/u/name", isNativeShell: true }), false, "no banner in shell");
assert.equal(
  shouldShowOpenInAppBanner({ ...base, pathname: "/u/name", dismissedAt: base.now - 1000 }),
  false,
  "cooldown suppresses"
);
assert.equal(
  shouldShowOpenInAppBanner({ ...base, pathname: "/u/name", dismissedAt: base.now - 8 * 24 * 3600 * 1000 }),
  true,
  "banner returns after cooldown"
);

/* Deep links: intent fallback stays web without store, store when set. */
const intent = bannerDeepLink({ platform: "android", pathname: "/u/name", search: "", storeUrl: null });
assert.match(intent, /^intent:\/\/whi-sper\.me\/u\/name#Intent;scheme=https;package=com\.whisper\.app;/);
assert.ok(intent.includes(encodeURIComponent("https://whi-sper.me/u/name")), "fallback = stay on web");
const intentStore = bannerDeepLink({ platform: "android", pathname: "/u/name", search: "", storeUrl: "https://play.example/app" });
assert.ok(intentStore.includes(encodeURIComponent("https://play.example/app")), "fallback = store when configured");
assert.equal(
  bannerDeepLink({ platform: "ios", pathname: "/u/name", search: "", storeUrl: null }),
  "whisper://u?username=name"
);
assert.equal(
  bannerDeepLink({ platform: "ios", pathname: "/post/" + UUID, search: "", storeUrl: null }),
  `whisper://whisper-detail?postId=${UUID}`
);

/* Banner component + metadata gating. */
const banner = read("components/OpenInAppBanner.tsx");
assert.match(banner, /BANNER_DISMISS_KEY/);
assert.match(banner, /var\(--theme-card\)/);
assert.match(banner, /var\(--theme-accent-contrast\)/);
assert.doesNotMatch(banner, /backdrop-filter|blur\(/, "no popup blur");
const layout = read("app/layout.tsx");
assert.match(layout, /APPLE_APP_ID[\s\S]{0,200}apple-itunes-app/, "smart-banner meta only with configured id");
assert.match(read("app/manifest.ts"), /PLAY_STORE_READY[\s\S]{0,300}related_applications/);

/* --- Paystack return: both binaries --- */
const paystack = read("app/api/paystack/return/route.ts");
assert.match(paystack, /href="whisper:\/\/coins"/, "Expo return");
assert.match(paystack, /href="whisperapp:\/\/coins"/, "Capacitor return");
assert.match(paystack, /href="\/coins"/, "website fallback");

/* --- No plain full-page navigation to claimed paths in web code ---
   (Android would hijack it into the app). Push-notification handler is
   exempt: it runs only inside the Capacitor WebView, where a full load
   stays in the shell. */
const scanDirs = ["app", "components", "lib"];
const offenders = [];
for (const dir of scanDirs) {
  const walk = (d) => {
    for (const entry of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      const rel = path.join(d, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const src = read(rel);
        if (/window\.location\.(href\s*=|assign\(|replace\()\s*[`"']\/(post|chat|call)\//.test(src)) {
          offenders.push(rel);
        }
        if (/<a\s[^>]*href=\{?[`"']\/(post|chat|call)\//.test(src)) offenders.push(rel);
      }
    }
  };
  walk(dir);
}
assert.deepEqual(offenders, [], `plain full-nav to claimed paths: ${offenders}`);

console.log("app links: ok");
