import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

/**
 * CallKeep's DECLARATIONS, not its JavaScript.
 *
 * `react-native-callkeep` can only present a call if the platform is told about
 * it twice: the Android manifest must declare its ConnectionService, and the
 * iOS app delegate must register PushKit and report a VoIP push to CallKit
 * before any JavaScript runs. Both files are generated at prebuild, so both are
 * produced by `plugins/withWhisperCallKeep.js` — and both are checked here,
 * through the plugin's pure patchers, without needing an Expo toolchain.
 *
 * The Swift and Objective-C below have never been compiled in this environment.
 * What is asserted is the contract the app depends on: the service is exported
 * behind its binding permission, `voip` survives alongside the modes already
 * declared, the launch hook precedes the super call, the delegate reports with
 * `fromPushKit`, and every patch is idempotent and loud when an anchor moves.
 */

const require = createRequire(import.meta.url);
/* The pure patches carry no `expo` import, so these run on a plain Node run —
   the mods that apply them are exercised by prebuild itself. */
const plugin = require("../plugins/callKeepPatches.js");
const root = path.resolve(import.meta.dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const SWIFT_TEMPLATE = `import Expo
import React
import ReactAppDependencyProvider

@UIApplicationMain
public class AppDelegate: ExpoAppDelegate {
  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

const OBJC_TEMPLATE = `#import "AppDelegate.h"
#import <React/RCTBundleURLProvider.h>

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions
{
  self.moduleName = @"main";
  return [super application:application didFinishLaunchingWithOptions:launchOptions];
}

@end
`;

test("the Android ConnectionService is declared, exported behind its binding permission, and idempotent", () => {
  const manifest = { application: [{ activity: [] }] };
  plugin.addConnectionService(manifest);

  const services = manifest.application[0].service;
  assert.equal(services.length, 1);
  const [service] = services;
  assert.equal(service.$["android:name"], "io.wazo.callkeep.VoiceConnectionService");
  assert.equal(service.$["android:permission"], "android.permission.BIND_TELECOM_CONNECTION_SERVICE");
  /* Exported so the SYSTEM can bind it; the permission above is what stops any
     other app doing the same. */
  assert.equal(service.$["android:exported"], "true");
  assert.deepEqual(service["intent-filter"][0].action[0].$, { "android:name": "android.telecom.ConnectionService" });

  const again = JSON.parse(JSON.stringify(manifest));
  plugin.addConnectionService(again);
  assert.equal(again.application[0].service.length, 1, "a re-run must not duplicate the service node");

  /* A manifest the library already patched is left exactly as it was. */
  const already = { application: [{ service: [{ $: { "android:name": plugin.CONNECTION_SERVICE } }] }] };
  const before = JSON.stringify(already);
  plugin.addConnectionService(already);
  assert.equal(JSON.stringify(already), before);
  assert.throws(() => plugin.addConnectionService({}), /no <application>/);
});

test("voip joins the background modes already declared and is never duplicated", () => {
  const plist = { UIBackgroundModes: ["remote-notification", "audio"] };
  plugin.addVoipBackgroundMode(plist);
  assert.deepEqual(plist.UIBackgroundModes, ["remote-notification", "audio", "voip"]);
  plugin.addVoipBackgroundMode(plist);
  assert.equal(plist.UIBackgroundModes.filter((mode) => mode === "voip").length, 1);
  /* A plist that declares nothing still gets the one mode CallKeep needs. */
  assert.deepEqual(plugin.addVoipBackgroundMode({}).UIBackgroundModes, ["voip"]);
});

test("the Swift app delegate registers PushKit at launch and reports a VoIP push to CallKit", () => {
  const patched = plugin.patchSwiftAppDelegate(SWIFT_TEMPLATE);

  assert.match(patched, /^import PushKit$/m);
  assert.match(patched, /^import RNCallKeep$/m);
  /* The registry starts BEFORE the super call, or the first push of a cold
     launch can arrive with no delegate attached. */
  assert.ok(patched.indexOf("whisperStartVoipRegistry()") < patched.indexOf("return super.application"));
  assert.match(patched, /registry\.desiredPushTypes = \[\.voIP\]/);
  assert.match(patched, /extension AppDelegate: PKPushRegistryDelegate/);
  assert.match(patched, /whisper\.voipToken/);

  /* iOS 13: report before the completion handler, through CallKeep. */
  const delegate = patched.slice(patched.indexOf("didReceiveIncomingPushWith"));
  assert.match(delegate, /RNCallKeep\.reportNewIncomingCall\(/);
  assert.match(delegate, /fromPushKit: true/);
  assert.ok(delegate.indexOf("reportNewIncomingCall") < delegate.indexOf("withCompletionHandler: { completion() }"));
  /* A push with no caller name must not print an identifier on the lock screen. */
  assert.match(delegate, /"Whisper User"/);
  assert.doesNotMatch(delegate, /handle: data\["callId"\]/);

  assert.equal(plugin.patchSwiftAppDelegate(patched), patched, "the patch is idempotent");
  assert.throws(() => plugin.patchSwiftAppDelegate("class AppDelegate {}"), /didFinishLaunchingWithOptions/);
});

test("the Objective-C app delegate gets the same three pieces", () => {
  const patched = plugin.patchObjcAppDelegate(OBJC_TEMPLATE);

  assert.match(patched, /#import <PushKit\/PushKit\.h>/);
  assert.match(patched, /#import <RNCallKeep\/RNCallKeep\.h>/);
  assert.match(patched, /static PKPushRegistry \*whisperVoipRegistry = nil;/);
  const bootstrap = patched.indexOf("whisperVoipRegistry = [[PKPushRegistry alloc]");
  assert.ok(bootstrap > 0 && bootstrap < patched.indexOf("return [super application:application"));
  assert.match(patched, /@interface AppDelegate \(WhisperPushKit\) <PKPushRegistryDelegate>/);
  assert.match(patched, /fromPushKit:YES/);
  assert.match(patched, /whisper\.voipToken/);

  assert.equal(plugin.patchObjcAppDelegate(patched), patched, "the patch is idempotent");
  assert.throws(() => plugin.patchObjcAppDelegate("@implementation AppDelegate @end"), /didFinishLaunchingWithOptions/);
});

test("app.json wires the plugin and declares voip, and the runtime keeps its Expo Go no-op boundary", () => {
  const appJson = JSON.parse(read("app.json"));
  assert.ok(
    appJson.expo.plugins.some((entry) => String(Array.isArray(entry) ? entry[0] : entry) === "./plugins/withWhisperCallKeep"),
    "the plugin must be registered or prebuild writes none of this"
  );
  assert.ok(appJson.expo.ios.infoPlist.UIBackgroundModes.includes("voip"));
  /* Still declared for the Telecom connection itself. */
  assert.ok(appJson.expo.android.permissions.includes("android.permission.MANAGE_OWN_CALLS"));

  /* One import site, and it must stay behind the native-module guard: the
     package builds a NativeEventEmitter at import time, which throws where the
     module is not linked (Expo Go) and would take app/_layout.tsx with it. */
  const callKeep = read("lib/calls/callKeep.ts");
  assert.match(callKeep, /hasNativeCallKeep\(\)/);
  assert.match(callKeep, /require\("react-native-callkeep"\)/);
  assert.doesNotMatch(callKeep, /^import .*from "react-native-callkeep"/m);

  const importers = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", "android", "ios", ".expo", "dist", "web-build", "tests"].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) {
        const source = fs.readFileSync(full, "utf8");
        /* Only the wrapper may touch the package — via `require`, never a
           static `import`. */
        if (/(from|require\()\s*"react-native-callkeep"/.test(source)) importers.push(path.relative(root, full));
      }
    }
  };
  walk(root);
  assert.deepEqual(importers, ["lib/calls/callKeep.ts"], `react-native-callkeep imported outside the wrapper: ${importers.join(", ")}`);
});
