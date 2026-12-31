import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("predictive back gated OFF in app.json and manifest plugin together", () => {
  const appJson = JSON.parse(read("app.json"));
  assert.equal(appJson.expo.android.predictiveBackGestureEnabled, false);
  assert.match(read("plugins/withWhisperAndroid.js"), /enableOnBackInvokedCallback"\] = "false"/);
});

test("no ABI split in any eas profile (universal APK only)", () => {
  const eas = JSON.parse(read("eas.json"));
  for (const [name, cfg] of Object.entries(eas.build)) {
    assert.equal(cfg.env?.WHISPER_ABI_SPLIT, undefined, name);
  }
});

test("MMKV native ops are wrapped and latch to fallback", () => {
  const src = read("lib/storage.ts");
  assert.match(src, /function nativeOp/);
  assert.match(src, /instanceFailed = true/);
  assert.doesNotMatch(src, /store\.getString\(key\) \?\? null;\n  return memory/);
});

test("entry graph: background reply lazy-requires heavy graph", () => {
  const src = read("lib/backgroundNotificationReply.ts");
  assert.doesNotMatch(src, /^import .*from "\.\/(dms|supabase|outbox)"/m);
  assert.match(src, /registerHeadlessTask/);
  const index = read("index.js");
  assert.ok(index.indexOf("headlessNotificationActions") < index.indexOf("backgroundNotificationReply"));
});

test("safeNotifications exports headless registration + correct enum", () => {
  const src = read("lib/safeNotifications.ts");
  assert.match(src, /export async function registerTaskAsync/);
  assert.match(src, /NewData: 0/);
  assert.match(src, /Failed: 2/);
});

test("screen-capture is lazy-required, never statically imported at root", () => {
  for (const rel of ["components/AppLockOverlay.tsx", "lib/useProtectedImage.ts"]) {
    assert.doesNotMatch(read(rel), /^import \* as ScreenCapture from "expo-screen-capture";/m, rel);
  }
});

test("welcome tiles sit fully inside orbit ring, no flex spacer gap", () => {
  const src = read("app/(auth)/onboarding.tsx");
  assert.match(src, /radius = orbitSize \/ 2 - tileSize \/ 2 - 8/);
  assert.doesNotMatch(src, /welcomeSpacer/);
});

test("root back handler only pops when canGoBack", () => {
  const src = read("app/_layout.tsx");
  assert.doesNotMatch(src, /Fallback: check segments depth/);
  assert.match(src, /preventAutoHideAsync\(\)\.catch/);
});
