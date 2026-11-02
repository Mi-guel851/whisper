import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { test } from "node:test";
import { loadStripped } from "./helpers/load-stripped.mjs";
import { androidDataOnlyNode } from "../../supabase/functions/_shared/pushPayload.ts";
import { startPushRegistrationRetry } from "../lib/pushRegistrationRetry.ts";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
function plugin(path) {
  const require = createRequire(new URL("../" + path, import.meta.url));
  const module = { exports: {} };
  vm.runInNewContext(read(path), { module, exports: module.exports, require: name => name === "expo/config-plugins" ? { createRunOncePlugin: fn => fn } : require(name) });
  return module.exports;
}
const require = createRequire(import.meta.url);
const sources = require("../plugins/pushRecoverySources.js")("com.whisper.app");
const sharedVersion = require("../plugins/notificationRendererVersion.js");

test("push diagnostics report the shared renderer version without cross-module Kotlin references", () => {
  const notificationPlugin = plugin("plugins/withWhisperNotifications.js");
  const rendererVersion = /const val RENDERER_VERSION = "([^"]+)"/.exec(notificationPlugin.WHISPER_POLICY_KOTLIN)?.[1];
  const pushVersion = /private const val WHISPER_NOTIFICATION_RENDERER_VERSION = "([^"]+)"/.exec(sources.WhisperPushPackage)?.[1];
  assert.ok(rendererVersion, "notification policy renderer version is missing");
  assert.equal(rendererVersion, sharedVersion, "policy source must use the shared renderer revision");
  assert.equal(pushVersion, sharedVersion, "push diagnostics must use the shared renderer revision");
  assert.equal(pushVersion, rendererVersion);
  assert.match(sources.WhisperPushPackage, /result\.putString\("rendererVersion", WHISPER_NOTIFICATION_RENDERER_VERSION\)/);
  assert.doesNotMatch(sources.WhisperPushPackage, /expo\.modules\.notifications\.whisper\.WhisperNotificationPolicy/);
});

test("the APK verifier and push-health UI read the shared renderer revision", () => {
  const verifier = read("scripts/verify-apk.mjs");
  const healthUi = read("components/PushDeliveryStatus.tsx");
  const jvmFixture = read("scripts/test-sound-builders-jvm.mjs");
  assert.match(verifier, /notificationRendererVersion\.js/);
  assert.doesNotMatch(verifier, /whisper-android-notifications-\d+/);
  assert.match(healthUi, /notificationRendererVersion/);
  assert.doesNotMatch(healthUi, /whisper-android-notifications-\d+/);
  assert.match(jvmFixture, /notificationRendererVersion\.js/);
  assert.doesNotMatch(jvmFixture, /whisper-android-notifications-\d+/);
});

test("ordinary chat alerts don't consume FCM's four collapse-key slots; call controls keep expiry", () => {
  for (let i = 0; i < 12; i++) {
    const node = androidDataOnlyNode({ collapseKey: "message-chat-" + i, directBootReady: true });
    assert.equal(node.collapse_key, undefined); assert.equal(node.priority, "high");
    assert.equal(node.direct_boot_ok, true); assert.equal(node.ttl, "86400s");
    assert.equal(node.notification, undefined);
  }
  assert.equal(androidDataOnlyNode({ collapseKey: "call-cancel-one", ttl: "60s" }).collapse_key, "call-cancel-one");
  assert.equal(androidDataOnlyNode({ ttl: "60s" }).ttl, "60s");
  assert.equal(androidDataOnlyNode().direct_boot_ok, undefined);
});

test("every Android sender gates pre-unlock delivery on the enrolled device capability", () => {
  for (const sender of ["notify-on-notification", "notify-new-direct-message", "notify-new-feed-post", "notify-friend-request"]) {
    const source = readFileSync(new URL("../../supabase/functions/" + sender + "/index.ts", import.meta.url), "utf8");
    assert.match(source, /select\("fcm_token[^"\n]*direct_boot_ready/);
    assert.match(source, /directBootReady: (t|row)\.direct_boot_ready === true/);
  }
});

test("prebuild emits one direct-boot FCM service, protected job and reboot recovery exactly once", () => {
  const api = plugin("plugins/withWhisperPushRecovery.js");
  const manifest = { manifest: { application: [{}] } };
  api.patchManifest(manifest, "com.whisper.app");
  const once = JSON.stringify(manifest); api.patchManifest(manifest, "com.whisper.app");
  assert.equal(JSON.stringify(manifest), once);
  const app = manifest.manifest.application[0];
  const fcm = app.service.filter(row => row["intent-filter"]);
  assert.equal(fcm.length, 1); assert.equal(fcm[0].$["android:directBootAware"], "true");
  assert.equal(fcm[0].$["android:exported"], "false");
  assert.ok(app.service.some(row => row.$["tools:node"] === "remove" && row.$["android:name"].endsWith("ExpoFirebaseMessagingService")));
  assert.ok(app.service.some(row => row.$["android:permission"] === "android.permission.BIND_JOB_SERVICE"));
  assert.match(once, /USER_UNLOCKED/); assert.match(once, /LOCKED_BOOT_COMPLETED/);
  const gradle = api.patchGradle("dependencies {}\n");
  assert.equal(api.patchGradle(gradle), gradle);
  // firebase-messaging-directboot must stay on a messaging 23+ line: the 20.x
  // artifact drags in firebase-iid, whose classes are now bundled in messaging
  // and break :app:checkReleaseDuplicateClasses.
  const directBoot = gradle.match(/firebase-messaging-directboot:(\d+)\.(\d+)\.(\d+)/);
  assert.ok(directBoot, "directboot dependency is missing");
  assert.ok(Number(directBoot[1]) >= 23, `directboot ${directBoot[0]} pulls firebase-iid`);
  assert.match(gradle, /exclude group: 'com\.google\.firebase', module: 'firebase-iid'/);
  const application = "package com.whisper.app\nval packages = PackageList(this).packages.apply {\n}";
  const patched = api.patchApplication(application, "com.whisper.app");
  assert.equal(api.patchApplication(patched, "com.whisper.app"), patched);
  assert.throws(() => api.patchApplication("changed", "com.whisper.app"));
});

test("locked delivery avoids credential storage and payload text; unlocked delivery retains Expo's native delegate", () => {
  assert.match(sources.WhisperMessagingService, /class WhisperMessagingService : ExpoFirebaseMessagingService/);
  assert.ok(sources.WhisperMessagingService.indexOf("!WhisperPushRecovery.unlocked") < sources.WhisperMessagingService.indexOf("super.onMessageReceived"));
  assert.match(sources.WhisperLockedPush, /enabledBeforeUnlock/);
  assert.doesNotMatch(sources.WhisperLockedPush, /getString\("secret"|filesDir|message\.data\["body"\]|message\.data\["title"\]/);
  assert.match(sources.WhisperLockedPush, /setContentTitle\("Whisper"\)/);
  assert.match(sources.WhisperLockedPush, /setOnlyAlertOnce\(true\)/);
  assert.match(sources.WhisperPushRecovery, /if \(!unlocked\(context\)\) return/);
  assert.match(sources.WhisperMessagingService, /syncNotice/);
});

test("native token work uses a persisted constrained job, bounded retries and no account auth tokens", () => {
  const core = sources.WhisperPushRecovery;
  assert.match(core, /setRequiredNetworkType\(JobInfo.NETWORK_TYPE_ANY\)\.setPersisted\(true\)/);
  assert.match(core, /failures < 6/); assert.match(core, /connectTimeout = 7000; connection.readTimeout = 7000/);
  assert.match(core, /rotate_push_installation_token/); assert.match(core, /revoke_push_installation/);
  assert.match(core, /prefs\.getString\("secret", null\) != secret/);
  assert.doesNotMatch(core, /refresh_token|access_token|setInterval|AlarmManager/);
  assert.match(sources.WhisperPushJob, /tokenVersion/);
  assert.match(sources.WhisperPushJob, /TimeUnit.SECONDS/);
});

function recovery({ current = () => true, rpc = async () => ({ data: true, error: null }), native = true } = {}) {
  const events = [];
  const bridge = { provision: async () => { events.push("provision"); return { id: "installation", secret: "opaque-secret" }; },
    activate: async () => { events.push("activate"); return true; }, deactivate: () => events.push("deactivate"),
    status: async () => null, dismissLockedAlert() {} };
  const api = loadStripped(new URL("../lib/pushRecovery.ts", import.meta.url), {
    "react-native": { Platform: { OS: "android" }, NativeModules: native ? { WhisperPushRecovery: bridge } : {} },
    "./supabase": { supabase: { rpc: async (...args) => { events.push(args); return rpc(...args); } } },
  }, ["enrollPushRecovery", "deactivatePushRecovery", "getPushHealth"], { process: { env: { EXPO_PUBLIC_SUPABASE_URL: "https://example.test", EXPO_PUBLIC_SUPABASE_ANON_KEY: "public-key" } }, console: { warn() {} } });
  return { ...api, events, enroll: () => api.enrollPushRecovery("owner", "fcm-token", current) };
}

test("native recovery activates only after authenticated backend enrollment succeeds", async () => {
  const api = recovery(); assert.equal(await api.enroll(), true);
  assert.equal(api.events[1][0], "enroll_push_installation"); assert.equal(api.events.at(-1), "activate");
  const failed = recovery({ rpc: async () => ({ error: { code: "PGRST202" } }) });
  assert.equal(await failed.enroll(), false); assert.ok(!failed.events.includes("activate"));
});

test("a sign-out racing enrollment cannot activate the old account", async () => {
  let current = true;
  const api = recovery({ current: () => current, rpc: async () => { current = false; return { data: true }; } });
  assert.equal(await api.enroll(), false); assert.ok(!api.events.includes("activate"));
  assert.equal(api.events.at(-1), "deactivate");
});

test("an older Android binary keeps working without the recovery bridge", async () => {
  const api = recovery({ native: false });
  assert.equal(await api.enroll(), true); assert.equal(await api.getPushHealth(), null);
  api.deactivatePushRecovery(); assert.equal(api.events.length, 0);
});

test("foreground registration retries stop after three attempts and stop when backgrounded", async () => {
  const timers = [], cancelled = []; let calls = 0, foreground = true;
  const stop = startPushRegistrationRetry({ register: async () => { calls++; return null; }, canRetry: () => foreground,
    onForeground: () => () => {}, onReconnect: () => () => {},
    schedule: (work, ms) => { timers.push({ work, ms }); return () => cancelled.push(ms); } });
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  await flush();
  for (let i = 0; i < 3; i++) { assert.ok(timers[i]); timers[i].work(); await flush(); }
  assert.equal(calls, 4); assert.equal(timers.length, 3);
  assert.deepEqual(timers.map(row => row.ms), [8000, 30000, 120000]);
  stop();
  const queue = [];
  const stopOther = startPushRegistrationRetry({ register: async () => null, canRetry: () => foreground,
    onForeground: () => () => {}, onReconnect: () => () => {}, schedule: work => { queue.push(work); return () => {}; } });
  await flush(); foreground = false; queue[0](); await flush(); assert.equal(queue.length, 1); stopOther();
});

test("the SQL contract confines anonymous recovery to a secret-bound installation", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/202610310002_background_push_installations.sql", import.meta.url), "utf8");
  assert.match(sql, /push_installations enable row level security/);
  assert.match(sql, /revoke all on public.push_installations from public, anon, authenticated/);
  assert.match(sql, /v_owner uuid := auth.uid\(\)/);
  assert.match(sql, /fcm_token = p_fcm_token and user_id = v_owner/);
  assert.match(sql, /secret_hash <> pg_catalog.sha256/);
  assert.match(sql, /v_token.user_id <> v_lease.user_id/);
  assert.match(sql, /fcm_token = p_fcm_token and id <> v_token.id/);
  assert.match(sql, /sync_push_installation_snapshot after update/);
  assert.doesNotMatch(sql, /grant (select|all) on public.push_installations to (anon|authenticated)/);
});

test("notification presentation upgrades older diagnostics calls idempotently", () => {
  const api = plugin("plugins/withWhisperNotifications.js");
  const old = api.patchPresentationSource(api.PRESENTATION_ANCHOR).replace("postFailed(context, notification, error)", "postFailed(notification, error)");
  const patched = api.patchPresentationSource(old);
  assert.match(patched, /postFailed\(context, notification, error\)/);
  assert.equal(api.patchPresentationSource(patched), patched);
});
