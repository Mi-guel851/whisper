import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const pkg = JSON.parse(read("../package.json"));
const config = JSON.parse(read("../app.json")).expo;

test("SDK 57 enables its New Architecture runtime and Expo-matched worklets", () => {
  assert.equal(pkg.dependencies.expo, "~57.0.27");
  assert.equal(pkg.dependencies.react, "19.2.3");
  assert.equal(pkg.dependencies["react-native"], "0.86.3");
  assert.equal(pkg.dependencies["react-native-reanimated"], "4.5.1");
  assert.equal(pkg.dependencies["react-native-worklets"], "0.10.1");
  /* Task 35: SDK 57 removed this flag from the config schema — the New
     Architecture is always on, and leaving the key in made every build's
     config-schema validation (expo doctor) fail. Its absence IS the
     enablement now. */
  assert.equal(config.newArchEnabled, undefined);
  /* Glass is the app's own native view now (RenderEffect / UIVisualEffectView),
     so the managed blur package is deliberately not a dependency. */
  assert.equal(pkg.dependencies["expo-blur"], undefined);
  assert.equal(pkg.dependencies["expo-router"], "~57.0.25");
  assert.equal(pkg.dependencies["expo-glass-effect"], "~57.0.4");
  assert.equal(pkg.dependencies["react-native-gesture-handler"], "~2.32.0");
  assert.equal(pkg.devDependencies["babel-preset-expo"], "~57.0.14");
  assert.equal(pkg.devDependencies.typescript, "~6.0.3");

  /* The dock is SDK 57's native tab bar: react-native-screens' bottom tabs
     (UITabBarController / BottomNavigationView) through Expo Router. */
  const tabs = read("../app/(tabs)/_layout.tsx");
  assert.match(tabs, /from "expo-router\/unstable-native-tabs"/);
  assert.doesNotMatch(tabs, /from "expo-router\/js-tabs"/);
  assert.doesNotMatch(tabs, /from "@react-navigation\//);
  assert.match(tabs, /<NativeTabs/);
  assert.match(read("../lib/nativeTabBar.ts"), /name: "feed"/);
  assert.equal(pkg.dependencies["@react-navigation/native"], undefined);
  assert.equal(pkg.dependencies["@react-navigation/bottom-tabs"], undefined);
  assert.equal(pkg.dependencies["@react-navigation/native-stack"], undefined);
  const globalAi = read("../components/GlobalWhispersAi.tsx");
  assert.match(globalAi, /useIsFocused \} from "expo-router"/);

  const babel = read("../babel.config.js");
  assert.match(babel, /"react-native-worklets\/plugin",\s*\/\/ ← must stay last/);
  assert.doesNotMatch(babel, /react-native-reanimated\/plugin/);
});

test("essential native features resolve to SDK 57-compatible package peers", () => {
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
