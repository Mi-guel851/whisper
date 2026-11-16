import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * THE EAS INSTALL FAILURE, PINNED.
 *
 * The SDK 57 build died before Gradle ever ran:
 *
 *   npm ci --include=dev exited with non-zero code: 1
 *   `npm ci` can only install packages when your package.json and
 *   package-lock.json or npm-shrinkwrap.json are in sync.
 *   Missing: @react-native/metro-config@0.86.3 from lock file
 *   Missing: @react-native/babel-preset@0.86.3 from lock file
 *   ...
 *
 * `react-native-worklets` declares `@react-native/metro-config` as a *required*
 * peer (not an optional one), and nobody had it installed, so the lockfile the
 * build shipped simply had no entry for it — or for the two Metro packages and
 * three Babel plugins it drags in. npm 10 accepts that at `npm install` time
 * and then refuses it at `npm ci` time, which is the only place EAS installs.
 *
 * These tests are the cheap, offline version of `npm ci`'s sync check: they
 * read `package.json` and `package-lock.json`, never the network, so they run
 * in the normal `npm test` pass and fail on the machine of whoever broke the
 * lock instead of 6 minutes into a cloud build.
 */

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const pkg = readJson("../package.json");
const lock = readJson("../package-lock.json");

/** Every package the lockfile resolves, keyed by install path (`node_modules/x`). */
const locked = lock.packages;
const root = locked[""];

const sorted = (obj) =>
  Object.fromEntries(Object.entries(obj ?? {}).sort(([a], [b]) => a.localeCompare(b)));

test("the lockfile's root entry mirrors package.json's declared dependencies", () => {
  assert.equal(lock.name, pkg.name, "the lock belongs to this app, not a copied one");
  assert.equal(lock.lockfileVersion, 3, "npm 9+ reads v3; anything older rewrites the file");
  assert.deepEqual(
    sorted(root.dependencies),
    sorted(pkg.dependencies),
    "a dependency added to package.json without regenerating the lock fails `npm ci`"
  );
  assert.deepEqual(
    sorted(root.devDependencies),
    sorted(pkg.devDependencies),
    "same rule for devDependencies — `npm ci --include=dev` installs both"
  );
});

test("every declared dependency has a resolved entry in the lockfile", () => {
  const missing = [];
  for (const name of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]) {
    if (!locked[`node_modules/${name}`]) missing.push(name);
  }
  assert.deepEqual(missing, [], "these are declared but never resolved, so `npm ci` cannot install them");
});

test("every required peer dependency of a locked package is itself locked", () => {
  /* A peer marked `optional` in `peerDependenciesMeta` may legitimately be
     absent (`expo-widgets`, `@react-native-community/cli`, …). A peer that is
     not marked optional is the one npm 10 refuses to leave dangling. */
  const missing = [];
  for (const [path, entry] of Object.entries(locked)) {
    if (path === "") continue;
    const optional = entry.peerDependenciesMeta ?? {};
    for (const [name, range] of Object.entries(entry.peerDependencies ?? {})) {
      if (optional[name]?.optional) continue;
      if (!locked[`node_modules/${name}`]) missing.push(`${path} needs ${name}@${range}`);
    }
  }
  assert.deepEqual(
    missing,
    [],
    "a required peer with no lock entry is what `npm ci` reports as \"Missing: … from lock file\""
  );
});

test("the React Native and Expo pins that EAS builds against are present and exact", () => {
  /* `react-native@0.86.3` is what the SDK 57 native build compiles, and the
     Metro/Babel helpers above are versioned in lockstep with it. Asserting the
     trio keeps a loose `^` from silently moving the native toolchain. */
  assert.equal(pkg.dependencies["react-native"], "0.86.3");
  assert.equal(locked["node_modules/react-native"]?.version, "0.86.3");
  assert.equal(locked["node_modules/@react-native/metro-config"]?.version, "0.86.3");
  assert.equal(locked["node_modules/@react-native/babel-preset"]?.version, "0.86.3");
  assert.match(pkg.dependencies.expo, /^~57\./);
  assert.match(locked["node_modules/expo"]?.version ?? "", /^57\./);
});
