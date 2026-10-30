/**
 * WHISPER'S OS CALL REGISTRATION — generated at prebuild.
 *
 * WHY THIS FILE EXISTS
 *
 * `react-native-callkeep` lets the OS present a call: CallKit on iOS, Telecom
 * and ConnectionService on Android. Its native code is only half of that. The
 * platform also demands DECLARATIONS, and `whisper-native/android/` and
 * `whisper-native/ios/` are generated and not committed (see the note in
 * `plugins/withWhisperAndroid.js`), so both are written here on every prebuild,
 * the same way the call service and the notification patches are.
 *
 *   1. ANDROID — `io.wazo.callkeep.VoiceConnectionService` must be declared in
 *      the app manifest, guarded by BIND_TELECOM_CONNECTION_SERVICE and
 *      answering `android.telecom.ConnectionService`. The library's own
 *      manifest declares only its four permissions, not the service, so
 *      `displayIncomingCall` fails into `createIncomingConnectionFailed`
 *      unless the app adds this. Without it there is no Telecom registration,
 *      no self-managed call, and therefore no call audio session or
 *      volume-key behaviour — only Whisper's own full-screen notification.
 *
 *   2. iOS — `voip` in `UIBackgroundModes`, and a PushKit registry.
 *      A VoIP push is the only thing that can wake a killed iOS app to ring,
 *      and since iOS 13 the system requires that the push be REPORTED to
 *      CallKit immediately, from the native delegate, before any JavaScript
 *      runs. So the delegate is registered in the app delegate at launch and
 *      reports through `RNCallKeep.reportNewIncomingCall(..., fromPushKit:true)`.
 *
 * WHAT IT WRITES
 *
 *   AndroidManifest.xml
 *       <service io.wazo.callkeep.VoiceConnectionService> + intent-filter
 *   Info.plist
 *       UIBackgroundModes gains `voip` (existing modes are kept)
 *   AppDelegate (.swift, or .m on an Objective-C template)
 *       PushKit registry bootstrap + PKPushRegistryDelegate
 *
 * The four patches below are exported as pure functions so they can be tested
 * without an Expo toolchain (`tests/callkeep-plugin.test.mjs`); the `with*`
 * wrappers only feed them the generated files.
 *
 * WHAT IT DOES NOT CLAIM
 *
 * The Swift/Objective-C below has never been compiled in this environment (no
 * Xcode or Android SDK is available). It is anchored on the SDK 57 template
 * and throws rather than silently skipping if an anchor moves. Two things it
 * deliberately does NOT do:
 *
 *   - It does not upload the VoIP token. `pushRegistry(_:didUpdate:for:)`
 *     stores it in UserDefaults under `whisper.voipToken` and logs it; sending
 *     it to the server is a backend step (a `voip_tokens` row and an APNs
 *     VoIP push from the call RPC), not a prebuild one.
 *   - It does not add a CallKit entitlement plugin. `aps-environment` and the
 *     CallKit capability come from EAS credentials and the
 *     `react-native-callkeep` pod, as before.
 *
 * CallKeep remains optional at runtime: if the native module is absent the JS
 * wrapper in `lib/calls/callKeep.ts` is a no-op, and none of this is reached.
 */
const { withAndroidManifest, withAppDelegate, withInfoPlist, createRunOncePlugin } = require("expo/config-plugins");
const {
  CONNECTION_SERVICE,
  CONNECTION_SERVICE_PERMISSION,
  CONNECTION_SERVICE_ACTION,
  VOIP_BACKGROUND_MODE,
  addConnectionService,
  addVoipBackgroundMode,
  patchSwiftAppDelegate,
  patchObjcAppDelegate,
} = require("./callKeepPatches");

/* ------------------------------------------------------------------ */
/* Expo mods: WHERE the patches are applied                            */
/* ------------------------------------------------------------------ */

function withConnectionService(config) {
  return withAndroidManifest(config, (cfg) => {
    addConnectionService(cfg.modResults.manifest);
    return cfg;
  });
}

function withVoipBackgroundMode(config) {
  return withInfoPlist(config, (cfg) => {
    addVoipBackgroundMode(cfg.modResults);
    return cfg;
  });
}

function withPushKitRegistry(config) {
  return withAppDelegate(config, (cfg) => {
    const language = cfg.modResults.language;
    if (language === "swift") {
      cfg.modResults.contents = patchSwiftAppDelegate(cfg.modResults.contents);
      return cfg;
    }
    if (language === "objc" || language === "obj") {
      cfg.modResults.contents = patchObjcAppDelegate(cfg.modResults.contents);
      return cfg;
    }
    /* Unknown template language: fail loudly rather than ship an app that can
       never ring while terminated. */
    throw new Error(`withWhisperCallKeep: unsupported AppDelegate language "${language}"`);
  });
}

function withWhisperCallKeep(config) {
  config = withConnectionService(config);
  config = withVoipBackgroundMode(config);
  config = withPushKitRegistry(config);
  return config;
}

module.exports = createRunOncePlugin(withWhisperCallKeep, "withWhisperCallKeep", "1.0.0");
module.exports.CONNECTION_SERVICE = CONNECTION_SERVICE;
module.exports.CONNECTION_SERVICE_PERMISSION = CONNECTION_SERVICE_PERMISSION;
module.exports.CONNECTION_SERVICE_ACTION = CONNECTION_SERVICE_ACTION;
module.exports.VOIP_BACKGROUND_MODE = VOIP_BACKGROUND_MODE;
