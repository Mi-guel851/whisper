#!/usr/bin/env node
/**
 * Applies narrowly-scoped compatibility fixes to native dependencies that
 * cannot be expressed in app.json. This runs after npm installs and before
 * Expo prebuild/Gradle builds.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let paystackRoot;
try { paystackRoot = path.dirname(require.resolve("react-native-paystack-webview/package.json")); }
catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
if (paystackRoot) {
  require("./patch-paystack.cjs").patchPaystack(paystackRoot);
  console.log("Applied Paystack error and Android checkout cancellation handlers.");
}
let sharingRoot;
try { sharingRoot = path.dirname(require.resolve("expo-sharing/package.json")); }
catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
if (sharingRoot) {
  const { patchSharing } = require("../plugins/withWhisperShareCaption.js");
  patchSharing(sharingRoot, "android");
  patchSharing(sharingRoot, "ios");
  console.log("Applied image-and-caption sharing support for Android and iOS.");
}

let screensRoot;
try { screensRoot = path.dirname(require.resolve("react-native-screens/package.json")); }
catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
if (screensRoot) {
  require("./patch-native-tabs.cjs").patchNativeTabs(screensRoot);
  console.log("Applied native Android tab bar blur.");
}

const gradleFile = path.join(
  projectRoot,
  "node_modules",
  "@jacobjmc",
  "react-native-background-remover",
  "android",
  "build.gradle"
);
const staleAgp = /^([ \t]*)classpath ["']com\.android\.tools\.build:gradle:7\.2\.1["'][ \t]*$/m;

try {
  const source = readFileSync(gradleFile, "utf8");
  if (staleAgp.test(source)) {
    const patched = source.replace(
      staleAgp,
      "$1// AGP is supplied by the Expo/RN root project (8.12+); upstream 7.2.1 conflicts with SDK 55+."
    );
    writeFileSync(gradleFile, patched);
    console.log("Applied Expo SDK 55+ AGP compatibility patch to background-remover.");
  }
} catch (error) {
  if (error?.code === "ENOENT") {
    // Expo web-only/test installs may not install this direct native package.
    process.exit(0);
  }
  throw error;
}
