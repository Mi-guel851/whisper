/**
 * GUARDS FOR OVER-THE-AIR UPDATES (expo-updates).
 *
 * Before 1.0.2 the native app compiled its JavaScript into the APK and that was
 * the end of it: every fix needed a new binary, which is why the coins header
 * and the feed fixes could not reach an installed phone. `expo-updates` changes
 * that — but only while four values agree, and every one of them fails silently
 * when it does not:
 *
 *   1. **`expo-updates` in the binary.** A dependency in `package.json` and a
 *      real autolinked native module; without it a published bundle has nowhere
 *      to arrive.
 *   2. **`updates.url` = `https://u.expo.dev/<extra.eas.projectId>`.** A stale
 *      project id publishes to a project nobody runs.
 *   3. **A runtime version.** With `{"policy": "appVersion"}` it is
 *      `expo.version`; an update only reaches binaries reporting the same value,
 *      so bumping `version` silently strands every installed build.
 *   4. **One channel.** Local builds subscribe through
 *      `updates.requestHeaders["expo-channel-name"]`; EAS builds through
 *      `eas.json → build.<profile>.channel`. They must agree, because publishing
 *      to a channel no binary subscribes to reaches nobody.
 *
 * This file asserts all four against the real config, and runs the project's own
 * pre-publish audit (`whisper-native/scripts/check-ota.mjs`) so the script cannot
 * drift away from the files it is supposed to protect.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { inspectOta } from "../whisper-native/scripts/check-ota.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

const pkg = readJson("whisper-native/package.json");
const app = readJson("whisper-native/app.json").expo;
const eas = readJson("whisper-native/eas.json");
const lock = readJson("whisper-native/package-lock.json");
const docs = read("whisper-native/BUILD-ANDROID.md");

/* 1. The client is a real dependency, pinned to the SDK 57 line, and the
      lockfile agrees so `npm ci` in a clean checkout still installs it. */
assert.ok(pkg.dependencies["expo-updates"], "expo-updates is a runtime dependency");
assert.match(pkg.dependencies["expo-updates"], /^~57\./, "pinned to the SDK 57 line (expo 57.0.27)");
assert.ok(
  app.plugins.some((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === "expo-updates"),
  "the config plugin is applied by prebuild"
);
assert.equal(lock.packages[""].dependencies["expo-updates"], pkg.dependencies["expo-updates"]);
assert.ok(lock.packages["node_modules/expo-updates"], "the lockfile pins expo-updates");
assert.match(lock.packages["node_modules/expo-updates"].version, /^57\./);

/* 2/3/4. URL, runtime version, channel — asserted through the shipped audit so
      the script and the config cannot disagree. */
const ota = inspectOta(path.join(root, "whisper-native"));
assert.deepEqual(ota.problems, [], `check-ota reports: ${ota.problems.join(" | ")}`);

assert.equal(app.updates.enabled, true);
assert.equal(
  app.updates.url,
  `https://u.expo.dev/${app.extra.eas.projectId}`,
  "the update URL names this project"
);
assert.deepEqual(app.runtimeVersion, { policy: "appVersion" });
assert.equal(app.updates.requestHeaders["expo-channel-name"], "production");
/* Non-blocking startup: UpdateReadyPrompt checks on demand, so launch never
   waits on an update request; the native runtime stays EAS OTA-capable.
   "NEVER" is the schema-valid spelling of manual-only checking ("MANUAL"
   failed expo-doctor config validation). */
assert.equal(app.updates.fallbackToCacheTimeout, 0);
assert.equal(app.updates.checkAutomatically, "NEVER");

/* Every release profile publishes to the same channel the app subscribes to. */
const releaseProfiles = Object.entries(eas.build).filter(([, profile]) => !profile.developmentClient);
assert.ok(releaseProfiles.length >= 3, "preview, production and play are all covered");
for (const [name, profile] of releaseProfiles) {
  assert.equal(profile.channel, "production", `eas.json build.${name}.channel`);
}

/* A new OTA-capable binary is a new build: version and versionCode moved. */
assert.match(app.version, /^\d+\.\d+\.\d+$/, "the runtime version is derived from a semantic app version");
assert.ok(app.android.versionCode >= 5, "versionCode was bumped for the build that carries expo-updates");

/* 5. Publishing is one command, and there is a rollback and an audit. */
/* Platform-scoped ON PURPOSE: eas.json builds Android only, and bundling
   "all" platforms drags a web export into every OTA publish — which hard-
   fails without react-native-web (a dependency this project deliberately
   does not ship). Android-only keeps the publish to the bundles installed
   phones actually run. */
assert.equal(pkg.scripts.ota, "eas update --channel production --platform android --upload-source-maps");
/* No deep react-native-web imports anywhere: on web Metro aliases
   "react-native" to react-native-web, so source files must import platform
   APIs from "react-native" and let the alias do its job — a hardcoded
   react-native-web/dist path bricks every publish on machines without the
   package (the 2026-10-25 OTA failure). */
const crashGuard = read("whisper-native/lib/crashGuard.ts");
assert.ok(!crashGuard.includes("react-native-web/"), "crashGuard keeps platform imports aliasable");
assert.ok(pkg.scripts["ota:list"], "there is a way to see what is live");
assert.equal(pkg.scripts["ota:rollback"], "eas update:rollback --channel production");
assert.equal(pkg.scripts["check:ota"], "node scripts/check-ota.mjs");

/* 6. The documentation no longer claims updates are impossible — that sentence
      was true before 1.0.2 and would now be actively misleading. */
assert.doesNotMatch(docs, /`expo-updates` is not installed/);
assert.match(docs, /## 6d\. Over-the-air updates \(OTA\)/);
assert.match(docs, /npm run ota/);
assert.match(docs, /npm run check:ota/);
assert.match(docs, /runtime version must match/i);
assert.match(docs, /Two launches/i);

/* 7. THE DOWNLOAD ANNOUNCES ITSELF.
      "Download now, run on the next launch" is the right behaviour and, until
      2026-11-18, an invisible one: a published fix could sit unapplied on a
      phone while the person who published it concluded the fix had failed.
      These pins keep the two halves of the answer in place — the card that
      offers the restart, and the About row that names the bundle in use. */
const prompt = read("whisper-native/components/UpdateReadyPrompt.tsx");
const layout = read("whisper-native/app/_layout.tsx");
const lazyOverlays = read("whisper-native/components/LazyRootOverlays.tsx");
const settings = read("whisper-native/app/settings.tsx");

/* Mounted lazily (idle) so a cold start never evaluates expo-updates on the
   first frame — but mounted for everyone, signed in or not. */
assert.match(layout, /<LazyUpdateReadyPrompt \/>/, "the prompt is mounted in the root layout");
assert.match(lazyOverlays, /require\("@\/components\/UpdateReadyPrompt"\)/, "the lazy lane loads the real prompt");
assert.match(prompt, /AppState\.addEventListener\("change"/, "foreground re-checks (throttled)");
assert.match(prompt, /UPDATE_RECHECK_MS/, "rechecks are throttled");
assert.match(prompt, /outcome\.current\.state === "ready"/,
  "a ready card is never re-checked away (second fetch isNew=false)");
assert.match(prompt, /Updates\.checkForUpdateAsync\(\)/, "it asks the server for an update");
assert.match(prompt, /Updates\.fetchUpdateAsync\(\)/, "it downloads the bundle it found");
assert.match(prompt, /Updates\.reloadAsync\(\)/, "Restart is the same application a cold start does");
assert.match(prompt, /UPDATE_PROMPT_DELAY_MS/, "it waits for the first screen instead of covering it");
assert.match(prompt, /pointerEvents="box-none"/, "it never blocks the app underneath");
assert.match(prompt, /bounds\.isNew|fetched\.isNew/, "it only asks to restart into bytes that are actually new");
/* The card is a notice, like every other native notice: capped, not a bar. */
assert.match(prompt, /maxWidth: MAX_WIDTH/);
assert.match(prompt, /COLORS\.surfaceSolid/, "the restart card is an opaque surface, not a glass film");
assert.doesNotMatch(prompt, /backgroundColor: GLASS\.background/, "the restart card must not show the page through itself");
assert.match(settings, /bundleLabel\(\{/, "About names the running bundle");
assert.match(settings, /Updates\.updateId/);

/* The label itself: `embedded` until an OTA bundle is in play, then its short
   id — the one string that distinguishes "the fix is live" from "the fix is on
   the CDN". */
const { bundleLabel, shortUpdateId } = await import("../whisper-native/lib/updateInfo.ts");
assert.equal(shortUpdateId("3F9A21C8-1111-2222-3333-444455556666"), "3f9a21c");
assert.equal(shortUpdateId(null), null);
assert.equal(bundleLabel({ updateId: "3f9a21c8-1111-2222-3333-444455556666" }), "ota 3f9a21c");
assert.equal(bundleLabel({ isEmbedded: true }), "embedded");
assert.equal(bundleLabel({ enabled: false }), "embedded");
assert.equal(bundleLabel({}), "embedded", "an unknown bundle is the one that shipped in the binary");

console.log("native-ota-updates: ok");
