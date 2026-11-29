import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, root), "utf8"));
const app = read("app.json").expo,
  pkg = read("package.json"),
  lock = read("package-lock.json");
assert.equal(app.version, "1.4.0");
assert.equal(app.runtimeVersion.policy, "appVersion");
assert.equal(app.updates.requestHeaders["expo-channel-name"], "production");
assert.equal(app.android.allowBackup, false);
const cipher = app.plugins.find(
  (p) => Array.isArray(p) && p[0] === "expo-sqlite"
);
assert.equal(cipher?.[1]?.useSQLCipher, true);
assert.equal(
  app.ios.entitlements["com.apple.developer.default-data-protection"],
  "NSFileProtectionCompleteUntilFirstUserAuthentication"
);
for (const name of [
  "expo-sqlite",
  "expo-file-system",
  "expo-audio",
  "expo-image",
  "react-native-mmkv",
  "@shopify/flash-list",
  "expo-secure-store",
  "expo-crypto",
  "expo-network",
]) {
  assert.ok(pkg.dependencies[name], name);
  assert.ok(lock.packages?.[`node_modules/${name}`], `${name} lockfile`);
}
console.log(
  "Static native inputs checked: SQLCipher, secure storage, device encryption, dependencies, runtime 1.4.0 and production channel."
);
console.log(
  "A new APK is required. This does NOT verify an installed APK, execute native encryption or authorize OTA publication."
);
