/**
 * Android Baseline Profile wiring (Phase C finesse) — native-build gated.
 *
 * WHAT A BASELINE PROFILE BUYS
 * ART normally JIT-compiles / profile-guides the app from usage on each
 * phone, so the first launches after install/update — exactly the cold
 * starts users judge — run the least-compiled code. A Baseline Profile is
 * a list of classes/methods on the critical user journey (cold start →
 * feed → open chat) shipped in the APK/AAB; Android pre-compiles them at
 * install (via Play's cloud profiles / profileinstaller on older versions),
 * so first-launch code paths start compiled. It is the standard WhatsApp-
 * class cold-start lever and it is entirely a native-build artifact: no
 * OTA can add, change, or remove it.
 *
 * WHAT THIS PLUGIN DOES (all idempotent, applied on every prebuild because
 * android/ is generated and never committed)
 *   1. Gradle: adds `androidx.profileinstaller:profileinstaller` (pinned,
 *      like PINNED_NATIVE_VERSIONS in withWhisperAndroid.js) to
 *      android/app/build.gradle. This is the runtime that installs the
 *      profile on Android versions that need the app to do it itself.
 *   2. Manifest: declares ProfileInstallReceiver explicitly, mirroring the
 *      profileinstaller AAR's own declaration, so the merged manifest is
 *      deterministic and reviewable instead of depending on library-manifest
 *      merger behaviour. If a future profileinstaller bump changes the
 *      receiver's attributes, the merger will fail loudly at build time —
 *      update this declaration to match, never silence it with tools:replace.
 *   3. Profile file: copies the committed
 *      plugins/baseline-profile/baseline-prof.txt to
 *      android/app/src/main/baseline-prof.txt, where AGP compiles it into
 *      the packaged ART profile (assets/dexopt/baseline.prof) and merges
 *      library profiles. The committed file is currently a comment-only
 *      placeholder (see docs/BASELINE-PROFILE.md for how to generate the
 *      real one on a device) — an empty profile is a no-op, never a
 *      regression, and no rule in it may be hand-invented.
 *
 * SHIPPING: bundle with the next native/store build (the biometric-unlock
 * build, which already forces a runtime-version bump). Until a real
 * profile is generated on a device and committed over the placeholder,
 * this wiring changes nothing user-visible — that is deliberate.
 */
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  createRunOncePlugin,
} = require("expo/config-plugins");
const fs = require("fs");
const path = require("path");

/** Pinned exactly; bump deliberately and re-check the receiver below. */
const PROFILEINSTALLER_VERSION = "1.4.1";
const PROFILEINSTALLER_COORDINATE = `androidx.profileinstaller:profileinstaller:${PROFILEINSTALLER_VERSION}`;
const GRADLE_MARKER = "WHISPER_BASELINE_PROFILE";

const PROFILE_RECEIVER = {
  $: {
    "android:name": "androidx.profileinstaller.ProfileInstallReceiver",
    "android:directBootAware": "false",
    "android:enabled": "true",
    "android:exported": "true",
    "android:permission": "android.permission.DUMP",
  },
  "intent-filter": [
    {
      action: [
        { $: { "android:name": "androidx.profileinstaller.action.INSTALL_PROFILE" } },
        { $: { "android:name": "androidx.profileinstaller.action.SKIP_FILE" } },
        { $: { "android:name": "androidx.profileinstaller.action.SAVE_PROFILE" } },
        { $: { "android:name": "androidx.profileinstaller.action.BENCHMARK_OPERATION" } },
      ],
    },
  ],
};

/**
 * Add the profileinstaller dependency to app/build.gradle contents.
 * Pure + exported for tests. Anchors on the app module's `dependencies {`
 * block; refuses (throws) rather than guessing if the template changed.
 */
function applyBaselineProfileGradle(contents) {
  if (contents.includes(GRADLE_MARKER)) return contents;
  if (contents.includes("androidx.profileinstaller:profileinstaller")) return contents;
  const marker = /\ndependencies \{\n/;
  if (!marker.test(contents)) {
    throw new Error(
      "withWhisperBaselineProfile: could not find the app-level `dependencies {` block in android/app/build.gradle"
    );
  }
  const block = `    // ${GRADLE_MARKER} (plugins/withWhisperBaselineProfile.js): installs the
    // shipped Baseline Profile (src/main/baseline-prof.txt) at first launch.
    // Pinned exactly; see docs/BASELINE-PROFILE.md before bumping.
    implementation "${PROFILEINSTALLER_COORDINATE}"
`;
  return contents.replace(marker, (match) => match + block);
}

/**
 * Declare ProfileInstallReceiver in the parsed AndroidManifest object.
 * Pure + exported for tests. Idempotent: an existing declaration (ours from
 * a previous prebuild) is left untouched.
 */
function applyProfileInstallerManifest(manifest) {
  const main = manifest?.manifest;
  if (!main) return manifest;
  const application = main.application?.[0];
  if (!application) return manifest;
  const receivers = application.receiver ?? (application.receiver = []);
  const present = receivers.some(
    (entry) => entry?.$?.["android:name"] === "androidx.profileinstaller.ProfileInstallReceiver"
  );
  if (!present) receivers.push(JSON.parse(JSON.stringify(PROFILE_RECEIVER)));
  return manifest;
}

function withBaselineProfileGradle(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") {
      throw new Error("withWhisperBaselineProfile: the app build.gradle is not Groovy");
    }
    cfg.modResults.contents = applyBaselineProfileGradle(cfg.modResults.contents);
    return cfg;
  });
}

function withProfileInstallerManifest(config) {
  return withAndroidManifest(config, (cfg) => {
    cfg.modResults = applyProfileInstallerManifest(cfg.modResults);
    return cfg;
  });
}

/**
 * Copy the committed profile into the generated project. Refuses to write
 * unless prebuild actually generated android/ (same guard as the release
 * shrinking mod in withWhisperAndroid.js), and refuses a missing source so
 * a deleted placeholder fails the build instead of silently shipping
 * without the wiring this plugin promises.
 */
function withBaselineProfileFile(config) {
  return withDangerousMod(config, [
    "android",
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const appDir = path.join(projectRoot, "android", "app");
      if (!fs.existsSync(path.join(appDir, "build.gradle"))) {
        throw new Error(
          "withWhisperBaselineProfile: android/app/build.gradle does not exist — " +
            "the baseline profile needs a generated android/ project. Run `npx expo prebuild --platform android`."
        );
      }
      const source = path.join(projectRoot, "plugins", "baseline-profile", "baseline-prof.txt");
      if (!fs.existsSync(source)) {
        throw new Error(
          "withWhisperBaselineProfile: plugins/baseline-profile/baseline-prof.txt is missing — " +
            "restore the placeholder or the device-generated profile (docs/BASELINE-PROFILE.md)."
        );
      }
      const destination = path.join(appDir, "src", "main", "baseline-prof.txt");
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
      return cfg;
    },
  ]);
}

function withWhisperBaselineProfile(config) {
  config = withBaselineProfileGradle(config);
  config = withProfileInstallerManifest(config);
  config = withBaselineProfileFile(config);
  return config;
}

module.exports = createRunOncePlugin(
  withWhisperBaselineProfile,
  "withWhisperBaselineProfile",
  "1.0.0"
);
module.exports.__forTests = {
  PROFILEINSTALLER_VERSION,
  PROFILEINSTALLER_COORDINATE,
  PROFILE_RECEIVER,
  applyBaselineProfileGradle,
  applyProfileInstallerManifest,
};
