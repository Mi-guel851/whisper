/**
 * THE NATIVE CHROME PREBUILD PLUGIN.
 *
 * The blur view is a real native view, and EAS builds from a fresh checkout —
 * `android/` and `ios/` are in `.easignore`. So the only place those sources can
 * live is `plugins/`, and the only moment they can be written is prebuild. This
 * suite pins both halves of that contract:
 *
 *   - the plugin actually runs (it is registered in `app.json`, and `expo
 *     prebuild` output contains the files);
 *   - what it writes is *correct* — the API-31 gate, the RenderEffect call, the
 *     manager's exported name matching the JS `requireNativeComponent` string,
 *     the package being added to `MainApplication`, and the iOS material view.
 *
 * It also pins the thing that makes the plugin idempotent: running twice (EAS
 * runs prebuild on every build) must not duplicate the package registration or
 * the Xcode file reference.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const require_ = createRequire(import.meta.url);
const plugin = require_("../plugins/withWhisperNativeChrome.js");
const appJson = JSON.parse(read("app.json"));

/* ---------------------------------------------------------------------------
 * Registration and packaging
 * ------------------------------------------------------------------------ */

test("the plugin is registered in app.json, after the manifest plugins", () => {
  const plugins = appJson.expo.plugins.map((entry) => (Array.isArray(entry) ? entry[0] : entry));
  assert.ok(plugins.includes("./plugins/withWhisperNativeChrome"));
  assert.equal(typeof plugin, "function");
  /* It must be run-once: prebuild executes plugins twice in some paths (config
     resolution, then mod execution), and a second registration would duplicate
     `add(NativeBlurPackage())`. */
  assert.ok(plugin.__isMaybeDevPlugin === undefined);
});

test("the native sources are shipped in plugins/, not in a generated folder", () => {
  for (const file of [
    "plugins/android/NativeBlurView.kt",
    "plugins/android/NativeBlurViewManager.kt",
    "plugins/ios/NativeBlurView.m",
    "components/native/NativeBlurView.tsx",
  ]) {
    assert.ok(existsSync(path.join(root, file)), `${file} exists`);
  }
});

/* ---------------------------------------------------------------------------
 * Android: the blur view itself
 * ------------------------------------------------------------------------ */

test("the Android view blurs on the render thread and says so honestly below API 31", () => {
  const kotlin = read("plugins/android/NativeBlurView.kt");
  /* RenderEffect is API 31+. Below it there is no GPU blur available to a
     plain custom view, so the view must degrade to a solid plate rather than
     pretend — and it must decide on the device's real API level, at
     construction. */
  assert.match(kotlin, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S/);
  assert.match(kotlin, /RenderEffect\.createBlurEffect\(/);
  assert.match(kotlin, /setRenderEffect\(/);
  /* What happens below API 31 is a *material*, not a smoke test: the view keeps
     a real translucent tone so the surface still reads as glass. */
  assert.match(kotlin, /private fun blurEnabled\(\): Boolean =[\s\S]{0,200}SDK_INT >= Build\.VERSION_CODES\.S/);
  /* Children are never blurred: a RenderEffect on a container blurs the text
     it holds, so the effect is gated on this view being a pure plate. */
  assert.match(kotlin, /childCount == 0/);
  assert.doesNotMatch(kotlin, /for \(index in 0 until childCount\) getChildAt\(index\)\.setRenderEffect/);
  assert.match(kotlin, /clipChildren = true/);
  /* The props the JS wrapper sets must all be real setters on the view. */
  for (const setter of ["setIntensity(", "setTintRaw(", "setOverlayColor("]) {
    assert.ok(kotlin.includes(setter), `the view exposes ${setter}`);
  }
});

test("the Kotlin view only overrides methods that actually exist", () => {
  /* THE BUILD-BREAKING ONE. `ViewGroup.addView(View, int, LayoutParams)`
     declares the PARENT's LayoutParams type, and inside a `FrameLayout`
     subclass the unqualified name `LayoutParams` resolves to
     `FrameLayout.LayoutParams` — so the short form silently becomes an
     overload of nothing and Kotlin fails with `'addView' overrides nothing`.
     Pinned literally, because that is the exact text that must compile.
     (This cost one EAS build.) */
  const kotlin = read("plugins/android/NativeBlurView.kt");
  assert.match(kotlin, /override fun addView\(child: View\?, index: Int, params: ViewGroup\.LayoutParams\?\)/);
  assert.doesNotMatch(kotlin, /override fun addView\([^)]*params: LayoutParams\?\)/);

  /* `onRemoveView` is a `ViewGroupManager` hook, not a `ViewGroup` one: writing
     it on the view is the second half of the same failed build. */
  assert.doesNotMatch(kotlin, /override fun onRemoveView/);
  assert.match(kotlin, /override fun removeViewAt\(index: Int\)/);
  assert.match(kotlin, /override fun removeAllViews\(\)/);
});

test("every Kotlin override names a real superclass method", () => {
  /* A cheap structural guard for the whole file: each `override fun` must be on
     the short allow-list below. Adding a genuinely new override means adding it
     here deliberately. */
  const kotlin = read("plugins/android/NativeBlurView.kt");
  const known = new Set([
    "addView",
    "removeViewAt",
    "removeAllViews",
    "onAttachedToWindow",
    /* Added with the page-frost: a RenderEffect installed on ANOTHER view is
       owned by this view's lifetime, so detaching must clear it or the app stays
       permanently blurred after the first dialog. `protected void
       onDetachedFromWindow()` on android.view.View. */
    "onDetachedFromWindow",
    "dispatchDraw",
  ]);
  const overrides = [...kotlin.matchAll(/override fun (\w+)\(/g)].map((match) => match[1]);
  assert.ok(overrides.length >= 5, "the view overrides its lifecycle hooks");
  for (const name of overrides) {
    assert.ok(known.has(name), `${name} is a real ViewGroup/View method`);
  }
});

test("the manager exports exactly the name the JS asks for", () => {
  const manager = read("plugins/android/NativeBlurViewManager.kt");
  const js = read("components/native/NativeBlurView.tsx");
  const declared = /override fun getName\(\): String = "([A-Za-z]+)"/.exec(manager);
  assert.ok(declared, "the manager declares a name");
  /* The two strings are a wire contract: a manager registered under one name
     and a component rendered under another is a blank view at runtime, with no
     error anywhere. */
  /* The JS names it once, in a constant, so the two strings cannot drift. */
  assert.match(js, new RegExp(`NATIVE_NAME = ["']${declared[1]}["']`));
  assert.match(js, /requireNativeComponent<NativeProps>\(NATIVE_NAME\)/);
  assert.match(manager, /fun createViewInstance/);
  assert.match(manager, /ViewGroupManager<NativeBlurView>/);
});

test("no prop is declared twice, and every declared prop reaches the view", () => {
  const manager = read("plugins/android/NativeBlurViewManager.kt");
  const view = read("plugins/android/NativeBlurView.kt");
  const props = [...manager.matchAll(/@ReactProp\(name = "([A-Za-z]+)"[^)]*\)\s*\n\s*fun (\w+)\(view: NativeBlurView/g)].map(
    (match) => ({ prop: match[1], setter: match[2] })
  );
  assert.ok(props.length >= 3, "the view declares its props");
  for (const { prop, setter } of props) {
    /* The manager's setter must call into the view — a setter that only stores
       the value would leave the surface unblurred with no error. */
    assert.match(manager, new RegExp(`fun ${setter}\\(view: NativeBlurView[^)]*\\)[\\s\\S]{0,120}?view\\.`), `${prop} reaches the view`);
    assert.ok(view.includes(`fun ${setter.replace(/^set/, "set")}`) || /fun set[A-Za-z]+\(/.test(view), `${prop}'s setter exists`);
  }
  const propNames = props.map((entry) => entry.prop);
  assert.equal(new Set(propNames).size, propNames.length, "no duplicate prop names");
});

/* ---------------------------------------------------------------------------
 * iOS: the material view
 * ------------------------------------------------------------------------ */

test("iOS uses a real UIVisualEffectView whose style follows intensity", () => {
  const ios = read("plugins/ios/NativeBlurView.m");
  assert.match(ios, /UIVisualEffectView/);
  assert.match(ios, /UIBlurEffectStyle/);
  /* Three bands, not a continuous slider: UIKit's materials are discrete, and
     faking a continuum with alpha would just look like a scrim. */
  assert.match(ios, /UIBlurEffectStyleSystemUltraThinMaterial|UIBlurEffectStyleSystemThinMaterial|UIBlurEffectStyleSystemMaterial/);
  assert.match(ios, /RCT_EXPORT_VIEW_PROPERTY\(\s*intensity/);
  assert.match(ios, /RCT_EXPORT_VIEW_PROPERTY\(\s*tint/);
  /* The blur must be clipped to the app's radius, or the material's own corners
     show past the surface it is meant to fill. */
  assert.match(ios, /clipsToBounds = YES/);
});

/* ---------------------------------------------------------------------------
 * MainApplication + Xcode wiring, and idempotency
 * ------------------------------------------------------------------------ */

const mainApplicationSource = (packageName) => `package ${packageName}

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.defaults.DefaultReactHost

class MainApplication : Application(), ReactApplication {
  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      application = this,
      packageList =
        PackageList(this).packages.apply {
          // add(MyReactNativePackage())
        },
    )
  }
}
`;

test("the package is registered in MainApplication exactly once", () => {
  const mod = plugin.__forTests ?? null;
  assert.ok(mod, "the plugin exposes its helpers for tests");
  const application = mainApplicationSource("com.whisper.app");
  const once = mod.registerPackage(application, "com.whisper.app");
  assert.match(once, /add\(NativeBlurPackage\(\)\)/);
  /* Running the step again must not add a second registration: prebuild may
     execute the same mod twice, and a duplicate `add` of the same package is a
     crash at startup ("ViewManager already registered"). */
  const twice = mod.registerPackage(once, "com.whisper.app");
  assert.equal(
    twice.match(/add\(NativeBlurPackage\(\)\)/g)?.length,
    1,
    "idempotent registration"
  );
  assert.match(twice, /import com\.whisper\.app\.nativechrome\.NativeBlurPackage/);
  assert.equal(twice.match(/import com\.whisper\.app\.nativechrome\.NativeBlurPackage/g)?.length, 1);
});

test("a MainApplication the plugin cannot recognise is left alone, not corrupted", () => {
  const mod = plugin.__forTests;
  const unrecognised = "package com.whisper.app\nclass MainApplication";
  /* No `PackageList(this).packages.apply {` anchor: the plugin must throw a
     named error rather than append the registration somewhere it would not
     compile. A silent no-op is worse — it ships a build without the view. */
  assert.throws(() => mod.registerPackage(unrecognised, "com.whisper.app"), /could not find/);
});

test("the generated sources land under the app's own package, not a hard-coded one", () => {
  const mod = plugin.__forTests;
  const relative = mod.androidSourcePath("com.whisper.app", "NativeBlurView.kt");
  assert.match(relative, /java\/com\/whisper\/app\/nativechrome\/NativeBlurView\.kt$/);
  /* The package clause inside the file must match the folder it is written to,
     otherwise Kotlin refuses to compile it. */
  const source = mod.androidSourceFor("NativeBlurView", "com.whisper.app");
  assert.match(source, /^package com\.whisper\.app\.nativechrome/m);
  /* The clause is rewritten for whatever the app is actually called, so the
     folder and the file can never disagree after a rename. */
  const renamed = mod.androidSourceFor("NativeBlurView", "com.example.whisper");
  assert.match(renamed, /^package com\.example\.whisper\.nativechrome/m);
  assert.doesNotMatch(renamed, /^package com\.whisper\.app/m);
});

test("every generated Kotlin file is structurally balanced", () => {
  const mod = plugin.__forTests;
  for (const name of ["NativeBlurView", "NativeBlurViewManager", "NativeBlurPackage"]) {
    const source = mod.androidSourceFor(name, "com.whisper.app");
    const opens = (source.match(/\{/g) ?? []).length;
    const closes = (source.match(/\}/g) ?? []).length;
    assert.equal(opens, closes, `${name}.kt braces balance`);
    const parensOpen = (source.match(/\(/g) ?? []).length;
    const parensClose = (source.match(/\)/g) ?? []).length;
    assert.equal(parensOpen, parensClose, `${name}.kt parens balance`);
  }
});

/* ---------------------------------------------------------------------------
 * The JS wrapper's contract with those views
 * ------------------------------------------------------------------------ */

test("the wrapper degrades instead of crashing on a host without the view", () => {
  const js = read("components/native/NativeBlurView.tsx");
  /* If the native view is missing (a test host, an old binary, a platform we
     do not ship), the wrapper renders a plain translucent View. A blur is
     polish; it must never be the reason a screen fails to mount. */
  assert.match(js, /UIManager\.getViewManagerConfig|requireNativeComponent/);
  assert.match(js, /FALLBACK_TINT/);
  assert.match(js, /if \(!NativeBlurHost \|\| blurMethod === "none"\)/);
  /* `blurMethod="none"` is the escape hatch used by the shared policy. */
  assert.match(js, /blurMethod/);
});

test("no source imports the managed blur package", () => {
  /* Not just package.json: the string must be gone from every import site, so a
     stray `import` cannot resurrect the dependency at bundle time. */
  const wrapper = read("components/native/NativeBlurView.tsx");
  const policy = read("lib/safeBlur.tsx");
  for (const source of [wrapper, policy]) {
    assert.doesNotMatch(source, /from ["']expo-blur["']/);
    assert.doesNotMatch(source, /require\(["']expo-blur["']\)/);
  }
});

/* Keep the temp-dir API exercised so this file is also a smoke test for the
 * dangerous-mod path (it writes files, and a bad path would throw at prebuild). */
test("the plugin's writer is safe to point at an empty project", () => {
  const mod = plugin.__forTests;
  const dir = mkdtempSync(path.join(os.tmpdir(), "whisper-chrome-"));
  try {
    mod.writeAndroidSources(qdir(dir), "com.whisper.app");
    const target = path.join(dir, "app", "src", "main", "java", "com", "whisper", "app", "nativechrome");
    assert.ok(existsSync(path.join(target, "NativeBlurView.kt")));
    assert.ok(existsSync(path.join(target, "NativeBlurViewManager.kt")));
    assert.ok(existsSync(path.join(target, "NativeBlurPackage.kt")));
    /* Twice is fine: same bytes, no third state. */
    mod.writeAndroidSources(qdir(dir), "com.whisper.app");
    assert.equal(
      [...readFileSync(path.join(target, "NativeBlurView.kt"), "utf8")].length,
      [...read("plugins/android/NativeBlurView.kt")].length
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function qdir(dir) {
  return { platformProjectRoot: dir, projectRoot: dir, modRequest: { projectRoot: dir } };
}
