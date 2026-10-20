#!/usr/bin/env node
/**
 * Builds the installable release APK — one command, deterministic inputs.
 *
 *   npm run apk
 *
 * What it does, in order:
 *
 *   1. checks the environment the app will be built with (`scripts/check-env.mjs`
 *      — the EXPO_PUBLIC_* values are inlined into the bundle, so a missing one
 *      is not a runtime error, it is a permanently wrong APK) and that the
 *      machine can build at all (JDK 17, Android SDK);
 *   2. `npx expo prebuild --platform android --clean` — regenerates android/
 *      from app.json + plugins/withWhisperAndroid.js, so the APK is built from
 *      the same configuration the dev client uses;
 *   3. `./gradlew assembleRelease` — Hermes bytecode, ARM-only ABIs, debug
 *      keystore signing (installable, never uploaded to Play as-is);
 *   4. verifies the produced file with scripts/verify-apk.mjs and prints where
 *      it is and how big it is.
 *
 * Env knobs:
 *   WHISPER_ABIS=x86_64,arm64-v8a   build for an emulator too (see the plugin)
 *   SKIP_PREBUILD=1                 keep the existing android/ folder
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { audit } from "./check-env.mjs";
import { inspectOta } from "./check-ota.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = path.join(projectRoot, "android");
const isWindows = process.platform === "win32";

function run(command, args, options = {}) {
  const label = [command, ...args].join(" ");
  console.log(`\n$ ${label}`);
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? projectRoot,
    stdio: "inherit",
    env: process.env,
    shell: isWindows,
  });
  if (result.status !== 0) {
    console.error(`\n✖ ${label} exited with ${result.status ?? result.signal}`);
    if (options.hint) console.error(options.hint);
    process.exit(result.status ?? 1);
  }
}

/** Fails early, with the fix, instead of 400 lines into a Gradle stack trace. */
function preflight() {
  const problems = [];

  const java = spawnSync("java", ["-version"], { encoding: "utf8" });
  if (java.status !== 0) {
    problems.push(
      "java is not on PATH. Gradle needs a JDK 17 — install one (Temurin 17) and set JAVA_HOME."
    );
  } else {
    const version = `${java.stderr || ""}${java.stdout || ""}`;
    if (!/"(\d+)\./.test(version) || !/(1[7-9]|2[0-9])\./.test(version)) {
      problems.push(
        `java is ${version.split("\n")[0].trim() || "unknown"} — Expo SDK 55+ needs JDK 17 or newer.`
      );
    }
  }

  const sdk =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    (existsSync(path.join(projectRoot, "android", "local.properties")) ? "local.properties" : "");
  if (!sdk) {
    problems.push(
      "ANDROID_HOME (or ANDROID_SDK_ROOT) is not set. Install the Android SDK — Android Studio's SDK Manager, or cmdline-tools — and export the path."
    );
  }

  if (problems.length) {
    console.error("\n✖ This machine cannot build an Android APK yet:\n");
    for (const problem of problems) console.error(`  • ${problem}`);
    console.error("");
    process.exit(1);
  }
}

/** A build with no Supabase URL/anon key produces an APK that cannot sign in.
 *  Stopping now is cheaper than a ten-minute Gradle run for a broken artifact. */
function checkEnvironment() {
  const { problems, missingOptional, warnings } = audit();
  for (const warning of warnings) console.warn(`⚠ ${warning}`);
  if (missingOptional.length) {
    console.warn(
      `⚠ ${missingOptional.length} optional EXPO_PUBLIC_* variable(s) are unset — the APK will use the` +
        `\n  app's built-in defaults for them. Run \`npm run check:env\` to see which, or` +
        `\n  \`eas env:pull --environment production\` to use the cloud values locally.`
    );
  }
  if (problems.length) {
    console.error("\n✖ This build would ship an APK with a broken configuration:\n");
    for (const problem of problems) console.error(`  • ${problem}`);
    console.error("\n  Fill in whisper-native/.env (see .env.example), then re-run `npm run apk`.\n");
    process.exit(1);
  }

  /* OTA is an enhancement, not a requirement: a build whose updates config is
     inconsistent is still a usable APK, it just can never receive a published
     bundle. Warned rather than fatal, so a config slip cannot block the only
     way to ship a binary. */
  const ota = inspectOta(projectRoot);
  for (const problem of ota.problems) {
    console.warn(`⚠ OTA: ${problem}`);
  }
  if (ota.problems.length === 0) {
    console.log(
      `OTA: this APK will subscribe to channel "${ota.channel}" at runtime version "${ota.runtimeVersion}".`
    );
  }
}

function ensureJavaHome() {
  /* Gradle reads JAVA_HOME or the java on PATH; Android's Gradle plugin wants
     the former. Derive it when the shell only has the latter. */
  if (process.env.JAVA_HOME) return;
  const which = spawnSync(isWindows ? "where" : "which", ["java"], { encoding: "utf8" });
  const javaPath = (which.stdout || "").split("\n")[0].trim();
  if (!javaPath) return;
  const home = path.dirname(path.dirname(javaPath));
  process.env.JAVA_HOME = home;
  console.log(`JAVA_HOME was unset; using ${home}`);
}

function latestApk() {
  const outputDir = path.join(androidDir, "app", "build", "outputs", "apk", "release");
  if (!existsSync(outputDir)) return null;
  const apks = readdirSync(outputDir)
    .filter((name) => name.endsWith(".apk"))
    .map((name) => path.join(outputDir, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return apks[0] ?? null;
}

checkEnvironment();
preflight();
ensureJavaHome();

if (!process.env.SKIP_PREBUILD) {
  run("npx", ["expo", "prebuild", "--platform", "android", "--clean"], {
    hint: "prebuild failed. Fix the message above and re-run `npm run apk`.",
  });
}

const gradlew = isWindows ? "gradlew.bat" : "./gradlew";
run(gradlew, ["assembleRelease", "--stacktrace"], {
  cwd: androidDir,
  hint:
    "Gradle failed. The usual causes:\n" +
    "  • no Android SDK platform/build-tools 35 — open Android Studio → SDK Manager\n" +
    "  • a stale android/ folder — re-run with SKIP_PREBUILD unset\n" +
    "  • out of memory — lower org.gradle.jvmargs in the prebuild output",
});

const apk = latestApk();
if (!apk) {
  console.error("\n✖ Gradle reported success but no APK was found under android/app/build/outputs/apk/release/");
  process.exit(1);
}

const megabytes = (statSync(apk).size / (1024 * 1024)).toFixed(1);
console.log(`\n✔ APK: ${apk} (${megabytes} MB)\n`);
console.log("Install it with:  adb install -r " + JSON.stringify(apk));
console.log("Double-check it with:  npm run verify:apk -- " + JSON.stringify(apk));
console.log(
  "\nIf the phone already has an app called Whisper, remove it first:\n" +
    "  adb uninstall com.whisper.app\n" +
    "The Capacitor project at the repository root declares the same package name,\n" +
    "so Android sees two different apps with one identity.\n" +
    "Troubleshooting (including \"app has stopped\"): see BUILD-ANDROID.md.\n"
);

run(process.execPath, [path.join(projectRoot, "scripts", "verify-apk.mjs"), apk]);
