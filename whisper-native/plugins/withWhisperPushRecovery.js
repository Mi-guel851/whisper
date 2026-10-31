/** Native FCM delivery/recovery; no React runtime or persistent socket required. */
const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withDangerousMod, withMainApplication, withAppBuildGradle, createRunOncePlugin } = require("expo/config-plugins");
const kotlinSources = require("./pushRecoverySources");
const EXPO_SERVICE = "expo.modules.notifications.service.ExpoFirebaseMessagingService";

function patchManifest(manifest, packageName) {
  const main = manifest.manifest;
  main.$ = { ...main.$, "xmlns:tools": "http://schemas.android.com/tools" };
  const app = main.application[0];
  const services = app.service ?? (app.service = []);
  // One FCM owner. Expo's implementation remains the unlocked delegate.
  const old = services.find(row => row.$?.["android:name"] === EXPO_SERVICE);
  if (old) old.$ = { ...old.$, "tools:node": "remove" };
  else services.push({ $: { "android:name": EXPO_SERVICE, "tools:node": "remove" } });
  const serviceName = packageName + ".push.WhisperMessagingService";
  if (!services.some(row => row.$?.["android:name"] === serviceName)) services.push({
    $: { "android:name": serviceName, "android:exported": "false", "android:directBootAware": "true" },
    "intent-filter": [{ action: [{ $: { "android:name": "com.google.firebase.MESSAGING_EVENT" } }] }],
  });
  const jobName = packageName + ".push.WhisperPushJob";
  if (!services.some(row => row.$?.["android:name"] === jobName)) services.push({ $: {
    "android:name": jobName, "android:permission": "android.permission.BIND_JOB_SERVICE", "android:exported": "false",
  } });
  const receivers = app.receiver ?? (app.receiver = []);
  const receiverName = packageName + ".push.WhisperPushBootReceiver";
  if (!receivers.some(row => row.$?.["android:name"] === receiverName)) receivers.push({
    $: { "android:name": receiverName, "android:exported": "false", "android:directBootAware": "true" },
    "intent-filter": [{ action: ["BOOT_COMPLETED", "LOCKED_BOOT_COMPLETED", "USER_UNLOCKED", "MY_PACKAGE_REPLACED"].map(action => ({ $: { "android:name": "android.intent.action." + action } })) }],
  });
  const permissions = main["uses-permission"] ?? (main["uses-permission"] = []);
  for (const name of ["RECEIVE_BOOT_COMPLETED", "ACCESS_NETWORK_STATE", "INTERNET", "POST_NOTIFICATIONS"]) {
    const permission = "android.permission." + name;
    if (!permissions.some(row => row.$?.["android:name"] === permission)) permissions.push({ $: { "android:name": permission } });
  }
  return manifest;
}
function patchApplication(source, packageName) {
  if (source.includes("add(WhisperPushPackage())")) return source;
  const marker = "PackageList(this).packages.apply {";
  if (!source.includes(marker)) throw new Error("withWhisperPushRecovery: MainApplication package anchor changed");
  if (!/^package\s+[.\w]+\s*$/m.test(source)) throw new Error("withWhisperPushRecovery: MainApplication has no package declaration");
  return source.replace(/^package\s+[.\w]+\s*$/m, line => line + `\nimport ${packageName}.push.WhisperPushPackage`)
    .replace(marker, marker + "\n              add(WhisperPushPackage())");
}
// Keep in lockstep with the firebase-messaging version Expo notifications pins
// (25.0.1 today). The old 20.2.0 directboot artifact pulled firebase-iid:20.2.0,
// whose classes now live inside firebase-messaging 23+, which failed the release
// build with "Duplicate class com.google.firebase.iid.FirebaseInstanceIdReceiver".
const DIRECT_BOOT_VERSION = "25.0.1";
function patchGradle(source) {
  const marker = "// WHISPER_DIRECT_BOOT_FCM";
  if (source.includes(marker)) return source;
  // The directboot extension supplies the Firebase direct-boot receiver. The
  // firebase-iid exclusion is a belt-and-braces guard: iid is dead upstream and
  // any transitive copy collides with the classes bundled in messaging 23+.
  return source + `\n${marker}\ndependencies {\n  implementation('com.google.firebase:firebase-messaging-directboot:${DIRECT_BOOT_VERSION}') {\n    exclude group: 'com.google.firebase', module: 'firebase-iid'\n  }\n}\n`;
}
function withWhisperPushRecovery(config) {
  const packageName = config.android?.package || "com.whisper.app";
  config = withAndroidManifest(config, cfg => { cfg.modResults = patchManifest(cfg.modResults, packageName); return cfg; });
  config = withMainApplication(config, cfg => {
    if (!["kt", "kotlin"].includes(cfg.modResults.language)) throw new Error("withWhisperPushRecovery requires MainApplication.kt");
    cfg.modResults.contents = patchApplication(cfg.modResults.contents, packageName); return cfg;
  });
  config = withAppBuildGradle(config, cfg => { cfg.modResults.contents = patchGradle(cfg.modResults.contents); return cfg; });
  return withDangerousMod(config, ["android", async cfg => {
    const dir = path.join(cfg.modRequest.platformProjectRoot, "app/src/main/java", ...packageName.split("."), "push");
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, source] of Object.entries(kotlinSources(packageName))) fs.writeFileSync(path.join(dir, name + ".kt"), source);
    return cfg;
  }]);
}
module.exports = createRunOncePlugin(withWhisperPushRecovery, "withWhisperPushRecovery", "1.0.0");
Object.assign(module.exports, { patchManifest, patchApplication, patchGradle, kotlinSources });
