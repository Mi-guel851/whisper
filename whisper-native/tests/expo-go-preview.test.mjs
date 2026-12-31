import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => readFileSync(path.join(rootDir, rel), "utf8");
const nodeRequire = createRequire(import.meta.url);

function walkSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(tsx?|jsx?)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

test("babel aliases route Expo Go restricted packages through safe shims without breaking subpaths", () => {
  const babelCore = nodeRequire("@babel/core");
  const transform = (code, filename = path.join(rootDir, "app/test-route.tsx")) =>
    babelCore.transformSync(code, {
      filename,
      cwd: rootDir,
      configFile: path.join(rootDir, "babel.config.js"),
    }).code;

  const compiled = transform(
    [
      'import * as Notifications from "expo-notifications";',
      'import { Asset, requestPermissionsAsync } from "expo-media-library";',
      'import { Directory, File, Paths } from "expo-file-system";',
      'import * as LegacyFs from "expo-file-system/legacy";',
      'import InCallManager from "react-native-incall-manager";',
      "export default [Notifications, Asset, requestPermissionsAsync, Directory, File, Paths, LegacyFs, InCallManager];",
    ].join("\n")
  );

  assert.match(compiled, /safeNotifications/);
  assert.match(compiled, /safeMediaLibrary/);
  assert.match(compiled, /safeFileSystem/);
  /* Glass is no longer a third-party package: every surface imports
     `@/lib/safeBlur`, which fronts the app's own native view, so there is no
     "expo-blur" specifier left for the Babel alias to redirect. */
  assert.doesNotMatch(compiled, /expo-blur/);
  assert.match(compiled, /safeInCallManager/);
  /* Legacy subpath routes through its own safe shim (lazy native require),
     never the modern safeFileSystem shim. */
  assert.match(compiled, /safeFileSystemLegacy/);
  assert.doesNotMatch(compiled, /safeFileSystem\/legacy/);
});

test("safe shims never use dynamic variable require() expressions that Metro refuses to bundle", () => {
  for (const rel of [
    "lib/safeNotifications.ts",
    "lib/safeMediaLibrary.ts",
    "lib/safeFileSystem.ts",
    "lib/safeFileSystemLegacy.ts",
    "lib/stickerCutout.ts",
  ]) {
    const src = read(rel);
    for (const match of src.matchAll(/\brequire\(([^)]*)\)/g)) {
      const arg = match[1].trim();
      assert.match(
        arg,
        /^["'][^"']+["']$/,
        `${rel} has a non-literal require(${arg}) which Metro bundler rejects`
      );
    }
  }
});

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

test("safeNotifications avoids top-level Expo Go push throws while keeping full dev/prod delegation", () => {
  const src = stripComments(read("lib/safeNotifications.ts"));
  /* Never eagerly imports the root entry or the push-token side-effect module at top level. */
  assert.doesNotMatch(
    src,
    /^import\s+(?!type\b).*from\s+["']\.\.\/node_modules\/expo-notifications\/build\/index["']/m
  );
  assert.doesNotMatch(src, /DevicePushTokenAutoRegistration/);
  /* Development and production builds delegate directly to upstream expo-notifications. */
  assert.match(src, /if \(isExpoGoRuntime\(\)\) return null;/);
  assert.match(src, /require\("\.\.\/node_modules\/expo-notifications\/build\/index"\)/);
});

test("safeMediaLibrary avoids eager ExpoMediaLibraryNext lookup and bridges to ExpoMediaLibrary in Expo Go", () => {
  const src = stripComments(read("lib/safeMediaLibrary.ts"));
  assert.doesNotMatch(src, /\brequireNativeModule\(/);
  assert.match(src, /requireOptionalNativeModule\("ExpoMediaLibraryNext"\)/);
  assert.match(src, /requireOptionalNativeModule\("ExpoMediaLibrary"\)/);
  assert.match(src, /legacy\.createAssetAsync\(/);
  assert.match(src, /legacy\.requestPermissionsAsync\(/);
});

test("custom native modules outside Expo Go are never statically imported at top level in app routes", () => {
  const guardedAllowlist = new Map([
    ["@jacobjmc/react-native-background-remover", new Set(["lib/stickerCutout.ts"])],
    ["@react-native-google-signin/google-signin", new Set(["lib/googleAuth.ts"])],
    ["react-native-webrtc", new Set(["lib/calls/webrtcStub.ts"])],
    ["expo-navigation-bar", new Set(["lib/systemBars.ts"])],
  ]);

  const files = [
    ...walkSourceFiles(path.join(rootDir, "app")),
    ...walkSourceFiles(path.join(rootDir, "components")),
    ...walkSourceFiles(path.join(rootDir, "lib")),
    ...walkSourceFiles(path.join(rootDir, "screens")),
  ];

  for (const full of files) {
    const rel = path.relative(rootDir, full).replace(/\\/g, "/");
    const src = stripComments(readFileSync(full, "utf8"));
    for (const [pkgName, allowedFiles] of guardedAllowlist.entries()) {
      const escaped = pkgName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      /* Value static imports (`import x from "pkg"`, `import * as x from "pkg"`, `import { x } from "pkg"`)
         evaluate eagerly before any runtime guard can check TurboModuleRegistry / NativeModules. */
      const eagerStaticImport = new RegExp(
        `^\\s*import\\s+(?!type\\b)[^;]*from\\s+["']${escaped}["']`,
        "m"
      );
      assert.doesNotMatch(
        src,
        eagerStaticImport,
        `${rel} statically imports ${pkgName} at top level, which crashes Expo Go route evaluation`
      );
      if (src.includes(pkgName)) {
        assert.ok(
          allowedFiles.has(rel),
          `${rel} references custom native module ${pkgName} outside its guarded wrapper`
        );
      }
    }
  }
});
