import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const read = (relative) => readFileSync(path(relative), "utf8");

/**
 * Phase C finesse guards: Android Baseline Profile wiring, Skia skeleton
 * shimmer + voice waveforms, and the finesse profiling checks.
 *
 * The safety properties pinned here: the profile placeholder contains no
 * invented rules; the plugin wiring is idempotent and native-build gated;
 * Skia is only ever lazy-loaded with a same-geometry fallback; mono never
 * sees violet; reduced motion never initialises a canvas; and no profiling
 * number is pre-filled anywhere.
 */

const skia = loadTsx(path("../lib/skiaFinesse.ts"));
const plugin = require("../plugins/withWhisperBaselineProfile.js").__forTests;

/* ------------------------------------------------------- baseline profile */

test("baseline profile placeholder: comment-only, no invented rules", () => {
  const profile = read("../plugins/baseline-profile/baseline-prof.txt");
  const rules = profile
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(rules, [], "placeholder must not claim device-generated rules");
  assert.match(profile, /GENERATED ON DEVICE/);
  assert.match(profile, /docs\/BASELINE-PROFILE\.md/);
});

test("baseline gradle wiring: pinned dep, idempotent, refuses unknown template", () => {
  const gradle = "android {\n}\n\ndependencies {\n    implementation \"com.facebook.react:react-android\"\n}\n";
  const once = plugin.applyBaselineProfileGradle(gradle);
  assert.match(once, /implementation "androidx\.profileinstaller:profileinstaller:1\.4\.1"/);
  assert.equal(plugin.applyBaselineProfileGradle(once), once, "second prebuild is a no-op");
  assert.throws(() => plugin.applyBaselineProfileGradle("android {\n}\n"), /dependencies/);
  assert.equal(plugin.PROFILEINSTALLER_COORDINATE, "androidx.profileinstaller:profileinstaller:1.4.1");
});

test("baseline manifest wiring: receiver declared once, DUMP-guarded", () => {
  const manifest = { manifest: { application: [{ $: { "android:name": ".MainApplication" } }] } };
  plugin.applyProfileInstallerManifest(manifest);
  plugin.applyProfileInstallerManifest(manifest);
  const receivers = manifest.manifest.application[0].receiver;
  assert.equal(receivers.length, 1, "idempotent across prebuilds");
  assert.equal(receivers[0].$["android:name"], "androidx.profileinstaller.ProfileInstallReceiver");
  assert.equal(receivers[0].$["android:permission"], "android.permission.DUMP");
  assert.equal(receivers[0].$["android:exported"], "true");
  const actions = receivers[0]["intent-filter"][0].action.map((a) => a.$["android:name"]);
  assert.deepEqual(actions, [
    "androidx.profileinstaller.action.INSTALL_PROFILE",
    "androidx.profileinstaller.action.SKIP_FILE",
    "androidx.profileinstaller.action.SAVE_PROFILE",
    "androidx.profileinstaller.action.BENCHMARK_OPERATION",
  ]);
});

test("baseline plugin registered in app.json and copies the committed profile", () => {
  const appJson = JSON.parse(read("../app.json"));
  assert.ok(appJson.expo.plugins.includes("./plugins/withWhisperBaselineProfile"));
  const source = read("../plugins/withWhisperBaselineProfile.js");
  assert.match(source, /baseline-prof\.txt/);
  assert.match(source, /src", "main", "baseline-prof\.txt/);
  assert.match(source, /native-build gated/i);
  const doc = read("../docs/BASELINE-PROFILE.md");
  assert.match(doc, /Macrobenchmark/);
  assert.match(doc, /dump-profiles/);
  assert.match(doc, /never hand-written/i);
  assert.match(doc, /biometric/);
  assert.doesNotMatch(doc, /\d+%\s*(faster|improvement)/i, "no invented improvement claim");
});

/* ------------------------------------------------------------ skia palette */

test("skia palette: mono is strictly black-and-white, dark keeps violet tint", () => {
  const mono = skia.skiaSkeletonPalette("mono");
  for (const value of Object.values(mono)) {
    assert.doesNotMatch(value, /139,92,246|#8B5CF6|violet/i, `mono ink ${value} has no violet`);
    const rgb = value.match(/rgba\((\d+),(\d+),(\d+),/);
    if (rgb) {
      const [r, g, b] = rgb.slice(1).map(Number);
      assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 12, `mono ink ${value} is near-neutral`);
    }
  }
  assert.match(skia.skiaSkeletonPalette("dark").tint, /139,92,246/);
});

test("skia decision: reduced motion and missing Skia always fall back", () => {
  assert.deepEqual(
    skia.decideSkiaSurface({ skiaLoaded: true, reducedMotion: false, width: 360, height: 200 }),
    { paint: "skia" }
  );
  assert.equal(
    skia.decideSkiaSurface({ skiaLoaded: true, reducedMotion: true, width: 360, height: 200 }).reason,
    "reduced-motion"
  );
  assert.equal(
    skia.decideSkiaSurface({ skiaLoaded: false, reducedMotion: false, width: 360, height: 200 }).reason,
    "skia-unavailable"
  );
  assert.equal(
    skia.decideSkiaSurface({ skiaLoaded: true, reducedMotion: false, width: 0, height: 200 }).reason,
    "unmeasured"
  );
});

test("shimmer band travels off-edge to off-edge, clamped", () => {
  const start = skia.shimmerBand(0, 400);
  const mid = skia.shimmerBand(0.5, 400);
  const end = skia.shimmerBand(1, 400);
  assert.ok(start.endX <= 0, "band starts off the left edge");
  assert.ok(end.startX >= 400, "band ends off the right edge");
  assert.ok(mid.startX < 200 && mid.endX > 200, "band crosses centre mid-sweep");
  assert.deepEqual(skia.shimmerBand(NaN, 400), skia.shimmerBand(0, 400));
});

test("skeleton shapes mirror preset geometry at any width", () => {
  const feed = skia.feedSkeletonShapes(3, 360);
  assert.equal(feed.height, 162 + 12 + 322 + 12 + 162);
  assert.ok(feed.shapes.every((s) => s.x >= 0 && s.x + s.width <= 360.01 && s.y + s.height <= feed.height));
  assert.equal(feed.shapes.filter((s) => s.tone === "card").length, 3);
  const chat = skia.chatListSkeletonShapes(8, 360);
  assert.equal(chat.height, 8 * 72 + 7 * 6);
  assert.ok(chat.shapes.every((s) => s.x + s.width <= 360.01));
  assert.deepEqual(skia.feedSkeletonShapes(0, 360), { height: 0, shapes: [] });
});

/* --------------------------------------------------------------- waveforms */

test("waveform rects: envelope, played split and geometry preserved", () => {
  const { width, rects } = skia.waveformBarRects([0, 50, 100], 3, 32, 0.5);
  assert.equal(width, 3 * 4.5 - 2);
  assert.equal(rects.length, 3);
  assert.equal(rects[0].height, 3, "silence keeps the 3px floor");
  assert.equal(rects[2].height, 32);
  assert.deepEqual(rects.map((r) => r.played), [true, true, false]);
  assert.deepEqual(skia.normalizePeaks([], 4), [12, 12, 12, 12]);
  const live = skia.liveWaveBarHeight({ index: 0, bars: 26, height: 22, phase: 0, metering: 1, active: true });
  assert.ok(live.height >= 3 && live.height <= 22 && live.opacity >= 0.76 && live.opacity <= 1);
  const idle = skia.liveWaveBarHeight({ index: 0, bars: 26, height: 22, phase: 0.5, metering: 1, active: false });
  assert.equal(idle.opacity, 0.72);
});

/* ------------------------------------------------------------------ wiring */

test("skia is lazy-only: static import lives in the canvas module alone", () => {
  const canvases = read("../components/skia/SkiaCanvases.tsx");
  assert.match(canvases, /from "@shopify\/react-native-skia"/);
  for (const file of [
    "../components/skia/loadSkiaCanvases.ts",
    "../components/skeleton/SkiaSkeleton.tsx",
    "../components/Waveform.tsx",
    "../components/LiveWaveform.tsx",
    "../components/skeleton/presets.tsx",
  ]) {
    const source = read(file);
    assert.doesNotMatch(source, /from "@shopify\/react-native-skia"/, `${file} must not statically import Skia`);
  }
  const loader = read("../components/skia/loadSkiaCanvases.ts");
  assert.match(loader, /import\("\.\/SkiaCanvases"\)/);
  assert.match(loader, /failed = true/, "failure latches instead of retrying per mount");
});

test("skeleton + waveform surfaces wired with fallbacks intact", () => {
  const presets = read("../components/skeleton/presets.tsx");
  assert.match(presets, /feedSkeletonShapes\(count, width\)/);
  assert.match(presets, /chatListSkeletonShapes\(count, width\)/);
  assert.match(presets, /<FeedCardSkeleton key=\{i\} media=\{i === 1\} \/>/, "pulse fallback retained");
  const skeleton = read("../components/skeleton/SkiaSkeleton.tsx");
  assert.match(skeleton, /useFocusedAnimation/, "sweep pauses off-focus/background/reduced-motion");
  assert.match(skeleton, /decideSkiaSurface/);
  const waveform = read("../components/Waveform.tsx");
  assert.match(waveform, /WaveformCanvas/);
  assert.match(waveform, /<Svg /, "SVG fallback retained");
  const live = read("../components/LiveWaveform.tsx");
  assert.match(live, /LiveWaveformCanvas/);
  assert.match(live, /useReducedMotion/);
  assert.match(live, /active && !reduced/, "reduced motion stops the phase loop");
  const primitives = read("../components/skeleton/primitives.tsx");
  assert.match(primitives, /PALETTE_ID === "mono"/, "fallback ink is mono-safe too");
});

/* ---------------------------------------------------------------- profiling */

test("measure script: finesse checks + baseline runbook, numbers never pre-filled", () => {
  const script = read("../scripts/measure-android.mjs");
  for (const name of ["morph-open", "sheet-drag-release", "skia-skeleton", "skia-waveform", "baseline-profile", "predictive-back"]) {
    assert.ok(script.includes(`"${name}"`), `finesse check ${name}`);
  }
  assert.match(script, /--baseline-profile/);
  assert.match(script, /observed: null/);
  const template = JSON.parse(read("../docs/perf-results-template.json"));
  assert.ok(Array.isArray(template.finesse) && template.finesse.length === 6);
  assert.ok(template.finesse.every((row) => row.observed === null && row.notes === null));
  const doc = read("../docs/DEVICE-PROFILING.md");
  assert.match(doc, /Finesse checks/);
  assert.match(doc, /BASELINE-PROFILE\.md/);
});
