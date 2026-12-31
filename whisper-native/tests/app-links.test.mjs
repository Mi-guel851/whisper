/**
 * ANDROID APP LINKS — the prebuild plugin and the binary's declarations.
 *
 * A verified `https://whi-sper.me/...` link is the difference between "the
 * whisper link opens the app" and "the whisper link opens a browser that asks
 * you to install the app you already have". Verification has two halves that
 * must agree:
 *
 *   declared in the APK   this plugin's intent filter (host, paths, autoVerify)
 *   published by the site  /.well-known/assetlinks.json (package + SHA-256)
 *
 * These tests pin the first half — the manifest shape, idempotency across
 * prebuilds, the host, and the app.json wiring — and that the custom URI scheme
 * that older installs use is still declared.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const { applyAppLinkFilters, APP_LINK_HOST, APP_LINK_PATHS } = require("../plugins/appLinkFilters.js");

assert.equal(APP_LINK_HOST, "whi-sper.me", "the canonical host, matching shared/publicOrigins.ts");
assert.ok(!APP_LINK_PATHS.some((entry) => entry.value === "/public-feed"), "the public feed stays on the web (smart banner offers the app)");
assert.ok(!APP_LINK_PATHS.some((entry) => entry.value.startsWith("/u/")), "the whisper link stays on the website");
assert.ok(
  APP_LINK_PATHS.some((entry) => entry.value === "/post/"),
  "a shared post opens in the app when it is installed"
);

/** A minimal expo-mod manifest: launcher activity + an unrelated filter. */
const manifest = (withExisting = false) => ({
  manifest: {
    application: [
      {
        activity: [
          {
            $: { "android:name": ".MainActivity" },
            "intent-filter": [
              {
                action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
                category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }],
              },
              ...(withExisting
                ? [
                    {
                      $: { "android:autoVerify": "true" },
                      action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
                      category: [{ $: { "android:name": "android.intent.category.BROWSABLE" } }],
                      data: [{ $: { "android:scheme": "https", "android:host": APP_LINK_HOST, "android:pathPrefix": "/old/" } }],
                    },
                  ]
                : []),
              {
                action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
                category: [{ $: { "android:name": "android.intent.category.BROWSABLE" } }],
                data: [{ $: { "android:scheme": "whisper", "android:host": "complete-profile" } }],
              },
            ],
          },
        ],
      },
    ],
  },
});

const applied = applyAppLinkFilters(manifest()).manifest.application[0].activity[0]["intent-filter"];
assert.equal(applied.length, 3, "one filter added; the launcher and custom-scheme filters are kept");
const filter = applied.find((entry) => (entry.data ?? []).some((data) => data.$["android:host"] === APP_LINK_HOST));
assert.ok(filter, "the app-link filter exists");
assert.equal(filter.$["android:autoVerify"], "true");
assert.deepEqual(
  filter.action.map((action) => action.$["android:name"]),
  ["android.intent.action.VIEW"]
);
assert.ok(filter.category.some((category) => category.$["android:name"] === "android.intent.category.DEFAULT"));
assert.ok(filter.category.some((category) => category.$["android:name"] === "android.intent.category.BROWSABLE"));

/* Every data element is fully specified. A bare path element would match any
   host in the filter and a bare host element would match any path — the two
   ways an app-link filter becomes a link hijack. */
assert.equal(filter.data.length, APP_LINK_PATHS.length);
for (const element of filter.data) {
  assert.equal(element.$["android:scheme"], "https");
  assert.equal(element.$["android:host"], APP_LINK_HOST);
  assert.ok(
    element.$["android:pathPrefix"] || element.$["android:path"],
    "a path is declared for every scheme+host pair"
  );
}
const paths = filter.data.map((element) => element.$["android:pathPrefix"] ?? element.$["android:path"]);
assert.deepEqual(paths, ["/post/", "/chat/", "/call/"], "exactly the claimed set");
assert.ok(!paths.includes("/public-feed") && !paths.includes("/notifications"));
assert.ok(!paths.includes("/"), "the root is not captured — the marketing site stays in the browser");
assert.ok(!paths.some((value) => value.includes("api")), "the API is not an app link");
assert.ok(!paths.includes("/u/"), "claimed paths must be routes the app renders natively");
assert.ok(paths.includes("/post/"), "a shared post is claimed, and resolves to whisper-detail");

/* Re-running the plugin (a second prebuild, or a dev build after a release
   build) must replace its own filter, not stack a duplicate that Android would
   reject as an ambiguous intent filter. */
const twice = applyAppLinkFilters(applyAppLinkFilters(manifest(true)));
const filters = twice.manifest.application[0].activity[0]["intent-filter"];
assert.equal(
  filters.filter((entry) => (entry.data ?? []).some((data) => data.$["android:host"] === APP_LINK_HOST)).length,
  1,
  "idempotent: exactly one filter for the canonical host"
);
assert.ok(
  !JSON.stringify(twice).includes("/old/"),
  "a stale filter for the same host is removed, not left alongside the new one"
);

/* The custom scheme survives — installs distributed before the migration open
   `whisper://` links and must keep working. */
assert.ok(JSON.stringify(twice).includes('"whisper"'), "the whisper:// scheme is untouched");

/* app.json declares the host for Expo (iOS universal links + plugin). */
const expo = JSON.parse(read("app.json")).expo;
assert.deepEqual(expo.ios.associatedDomains, ["applinks:whi-sper.me"]);
assert.equal(expo.scheme, "whisper");
assert.equal(expo.android.package, "com.whisper.app", "the package name the assetlinks file must list");
assert.equal(expo.ios.bundleIdentifier, "com.whisper.app");
assert.ok(
  expo.plugins.some((entry) => entry === "./plugins/withWhisperAppLinks"),
  "the plugin runs on every prebuild"
);
const wrapper = read("plugins/withWhisperAppLinks.js");
assert.match(wrapper, /require\("\.\/appLinkFilters"\)/, "the prebuild plugin applies the tested filter");
assert.match(wrapper, /withAndroidManifest/, "it writes the manifest at prebuild time");

/* The committed Capacitor shell declares the same host, and keeps scheme links. */
const capacitorManifest = fs.readFileSync(path.resolve(root, "../android/app/src/main/AndroidManifest.xml"), "utf8");
assert.match(capacitorManifest, /android:autoVerify="true"/);
assert.match(capacitorManifest, /android:host="whi-sper\.me"/);
assert.match(capacitorManifest, /android:scheme="whisperapp"/, "the shipped shell's scheme links are preserved");
assert.ok(!capacitorManifest.includes("whisper-anonymous.vercel.app"));
const capAuto = capacitorManifest.match(/<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/);
assert.ok(capAuto);
assert.deepEqual(
  [...capAuto[1].matchAll(/android:path(?:Prefix)?="([^"]+)"/g)].map((m) => m[1]).sort(),
  ["/call/", "/chat/", "/post/"],
  "Capacitor claims exactly the Expo set"
);

/* THE LINK HAS TO LAND SOMEWHERE.
   `expo-router` ships `prefixes: []`, so an https URL is not a route it can
   match by itself: `+native-intent` is what turns the delivered URL into a
   path. A claim without that mapping opens the app and leaves the reader on
   whatever screen was already mounted — the exact failure this pins. */
const nativeIntent = read("app/+native-intent.ts");
assert.match(nativeIntent, /export function redirectSystemPath/, "expo-router's hook is exported");
assert.match(nativeIntent, /whisper-detail/, "a post link resolves to the native post screen");
assert.match(nativeIntent, /nativeRouteForWhisperUrl/, "shared routing mapper (host-checked, id-validated)");
assert.match(nativeIntent, /\/public-feed/, "stale feed links still resolve");
assert.match(nativeIntent, /\/chat\//, "the existing chat claim keeps working");
assert.match(nativeIntent, /\/call\//, "the existing call claim keeps working");

const postRoute = read("app/post/[id].tsx");
assert.match(postRoute, /<Redirect href=\{\{ pathname: "\/whisper-detail", params: \{ postId \} \}\} \/>/);
assert.match(postRoute, /isRouteId\(postId\)/, "the route validates before it renders a post");
assert.match(postRoute, /router\.replace\("\/public-feed"\)/, "an incomplete link still has a way out");

console.log("android app links: ok");
