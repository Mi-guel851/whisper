import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const pkg = JSON.parse(read("../package.json"));
const config = JSON.parse(read("../app.json")).expo;

test("SDK 56 enables its New Architecture runtime and Expo-matched worklets", () => {
  assert.equal(pkg.dependencies.expo, "~56.0.23");
  assert.equal(pkg.dependencies.react, "19.2.3");
  assert.equal(pkg.dependencies["react-native"], "0.85.3");
  assert.equal(pkg.dependencies["react-native-reanimated"], "4.3.1");
  assert.equal(pkg.dependencies["react-native-worklets"], "0.8.3");
  assert.equal(config.newArchEnabled, true);
  assert.equal(pkg.dependencies["expo-blur"], "~56.0.4");
  assert.equal(pkg.devDependencies["babel-preset-expo"], "~56.0.20");
  assert.equal(pkg.devDependencies.typescript, "~6.0.3");

  const tabs = read("../app/(tabs)/_layout.tsx");
  assert.match(tabs, /from "expo-router\/js-tabs"/);
  assert.doesNotMatch(tabs, /from "@react-navigation\//);
  assert.match(tabs, /<Tabs\.Screen name="feed" \/>/);
  assert.match(tabs, /screenLayout=\{screenLayout\}/);
  assert.equal(pkg.dependencies["@react-navigation/native"], undefined);
  assert.equal(pkg.dependencies["@react-navigation/bottom-tabs"], undefined);
  assert.equal(pkg.dependencies["@react-navigation/native-stack"], undefined);
  const globalAi = read("../components/GlobalWhispersAi.tsx");
  assert.match(globalAi, /useIsFocused \} from "expo-router"/);

  const babel = read("../babel.config.js");
  assert.match(babel, /"react-native-worklets\/plugin",\s*\/\/ ← must stay last/);
  assert.doesNotMatch(babel, /react-native-reanimated\/plugin/);
});

test("essential native features resolve to current SDK 56-compatible packages", () => {
  assert.equal(pkg.dependencies["@config-plugins/react-native-webrtc"], "^15.0.2");
  const webrtcPlugin = JSON.parse(read("../node_modules/@config-plugins/react-native-webrtc/package.json"));
  assert.equal(webrtcPlugin.version, "15.0.2");
  assert.match(webrtcPlugin.peerDependencies.expo, />=?56/);
  assert.equal(pkg.dependencies["react-native-view-shot"], "5.1.0");
  assert.equal(pkg.dependencies["@react-native-google-signin/google-signin"], "^16.1.5");
  assert.equal(pkg.dependencies["react-native-incall-manager"], "^4.3.0");
  assert.equal(pkg.dependencies["react-native-webrtc"], "^124.0.8");
  assert.equal(pkg.dependencies["@jacobjmc/react-native-background-remover"], "^1.0.2");

  const googleSignin = JSON.parse(read("../node_modules/@react-native-google-signin/google-signin/package.json"));
  assert.equal(googleSignin.version, "16.1.5");
  assert.ok(googleSignin.codegenConfig, "Google Sign-In ships a New Architecture codegen spec");

  const backgroundRemover = JSON.parse(read("../node_modules/@jacobjmc/react-native-background-remover/package.json"));
  assert.ok(backgroundRemover.codegenConfig, "background removal ships a TurboModule spec");
  assert.equal(backgroundRemover.codegenConfig.type, "all");
  assert.ok(
    existsSync(new URL("../node_modules/@jacobjmc/react-native-background-remover/android/src/newarch/BackgroundRemoverSpec.kt", import.meta.url)),
    "background removal includes an Android New Architecture module"
  );
});

test("background removal reuses Expo/RN's Android Gradle plugin instead of pinning AGP 7.2.1", () => {
  assert.equal(pkg.scripts.postinstall, "node scripts/apply-native-patches.mjs");
  const patch = read("../scripts/apply-native-patches.mjs");
  assert.match(patch, /com\\\.android\\\.tools\\\.build:gradle:7\\\.2\\\.1/);
  const libraryGradle = read("../node_modules/@jacobjmc/react-native-background-remover/android/build.gradle");
  assert.doesNotMatch(libraryGradle, /classpath ["']com\.android\.tools\.build:gradle:7\.2\.1["']/);
  assert.match(libraryGradle, /AGP is supplied by the Expo\/RN root project/);
});
