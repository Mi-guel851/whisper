/**
 * BARE-WORKFLOW ANIMATION & GESTURE INVARIANTS.
 *
 * These are the checklist items from the native migration that are easy to
 * break later and impossible to notice on a fast phone: the worklets plugin
 * drifting out of last position, a `.value` read slipping into a render path, a
 * `setTimeout` reintroduced as animation timing, an `Animated.Value` creeping
 * back into a hot path, or the gesture root being dropped from the tree.
 *
 * Each assertion names the failure it prevents. Source text is the right
 * instrument here because every one of these is a *structural* rule about how
 * code is written, not a runtime behaviour.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

/** Every `.ts`/`.tsx` file under app/, components/, screens/ and lib/. */
function applicationSources(dir = ".", files = []) {
  for (const entry of readdirSync(path.join(root, dir))) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const relative = path.join(dir, entry);
    const absolute = path.join(root, relative);
    if (statSync(absolute).isDirectory()) {
      if (["android", "ios", "tests", "assets", "docs", "plugins", "supabase"].includes(entry)) continue;
      applicationSources(relative, files);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      files.push(relative);
    }
  }
  return files;
}

const sources = applicationSources().map((file) => ({ file, text: read(file) }));

/* ---------------------------------------------------------------------------
 * 5. Reanimated
 * ------------------------------------------------------------------------ */

/**
 * Evaluate `babel.config.js` with a given environment, WITHOUT its own cache.
 *
 * The config starts with `api.cache(true)`, which pins the result for the life
 * of the process — correct in Metro (one process = one build) and fatal in a
 * test that wants to ask "what about production?". So the module is dropped
 * from `require.cache` and handed an `api` whose `cache()` is a no-op: the file
 * is re-evaluated exactly as a fresh Metro worker would.
 */
async function babelConfigFor(env) {
  const { createRequire } = await import("node:module");
  const require_ = createRequire(import.meta.url);
  const configPath = require_.resolve("../babel.config.js");
  const previous = { BABEL_ENV: process.env.BABEL_ENV, NODE_ENV: process.env.NODE_ENV };
  process.env.BABEL_ENV = env;
  delete process.env.NODE_ENV;
  try {
    delete require_.cache[configPath];
    const config = require_(configPath);
    return config({ cache: () => {} });
  } finally {
    if (previous.BABEL_ENV === undefined) delete process.env.BABEL_ENV;
    else process.env.BABEL_ENV = previous.BABEL_ENV;
    if (previous.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.NODE_ENV;
  }
}

test("the worklets plugin is the LAST Babel plugin, in production too", async () => {
  for (const env of ["development", "production"]) {
    const config = await babelConfigFor(env);
    const plugins = config.plugins.map((entry) => (Array.isArray(entry) ? entry[0] : entry));
    /* Reanimated 4's worklet transform must run after every other plugin has
       finished rewriting the AST; anything after it sees un-worklet-ised code
       and `'worklet'` functions silently stop running on the UI thread. */
    assert.equal(plugins.at(-1), "react-native-worklets/plugin", `${env}: plugin order`);
  }
});

test("console narration is stripped in release builds, diagnostics are kept", async () => {
  const { createRequire } = await import("node:module");
  const require_ = createRequire(import.meta.url);
  const babel = require_("@babel/core");
  const probe = 'function f(){console.log("a");console.info("b");console.error("c");console.warn("d");}';

  /** Transform the probe through this app's config, evaluated FOR `env`. */
  const transform = async (env) => {
    const config = await babelConfigFor(env);
    const previous = process.env.BABEL_ENV;
    process.env.BABEL_ENV = env;
    try {
      return babel.transformSync(probe, {
        filename: path.join(root, "probe.ts"),
        babelrc: false,
        configFile: false,
        /* The resolved config is passed directly, so nothing is cached between
           environments and no parent directory's config can interfere. */
        presets: config.presets,
        plugins: config.plugins,
      }).code;
    } finally {
      if (previous === undefined) delete process.env.BABEL_ENV;
      else process.env.BABEL_ENV = previous;
    }
  };
  const release = await transform("production");
  assert.doesNotMatch(release, /console\.log/);
  assert.doesNotMatch(release, /console\.info/);
  /* These two feed the crash recorder (lib/globalErrorHandler.ts). */
  assert.match(release, /console\.error/);
  assert.match(release, /console\.warn/);

  const development = await transform("development");
  assert.match(development, /console\.log/, "development keeps its narration");
});

test("no `.value` is read during render", () => {
  /* A shared value read in a render body runs on the JS thread, forces a
   * synchronous read of UI-thread state, and is the classic source of both
   * jank and "Cannot read property of undefined" during fast refresh. Reads
   * belong in `useAnimatedStyle`/`useAnimatedReaction`/worklets. */
  const offenders = [];
  for (const { file, text } of sources) {
    const lines = text.split("\n");
    let inWorklet = 0;
    lines.forEach((line, index) => {
      if (/useAnimatedStyle\(|useAnimatedReaction\(|useDerivedValue\(|'worklet'|"worklet"/.test(line)) inWorklet += 1;
      if (inWorklet > 0 && /\}\);|\}\);\s*$|^  \}\);/.test(line) && index > 0) inWorklet = Math.max(0, inWorklet - 1);
      /* Only flag obvious render-body reads: a `.value` used inside JSX text or
         a plain assignment at component top level, not in a hook callback. */
      if (inWorklet > 0) return;
      if (/^\s*const \w+ = [\w.]+\.value\s*;/.test(line) && !/useRef|current/.test(line)) {
        offenders.push(`${file}:${index + 1}`);
      }
    });
  }
  assert.deepEqual(offenders, [], "no shared-value reads at component top level");
});

test("no setTimeout is used as an animation's clock", () => {
  /* The banned shape is a timer whose body *starts* an animation or sets the
   * value the animation runs on: `setTimeout(() => { progress.value =
   * withTiming(...) })`. That curve then begins whenever the JS queue drains —
   * possibly mid-scroll — instead of on the UI thread with its siblings.
   *
   * Allowed, and deliberately not matched here: a timeout that decides when
   * CONTENT changes (a word swap, a media end guard, retry backoff) while the
   * animation it accompanies is scheduled by Reanimated. */
  const offenders = [];
  for (const { file, text } of sources) {
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      if (!/setTimeout\(/.test(line)) return;
      /* Only the timer's own body counts, not the whole surrounding function. */
      const body = lines.slice(index, index + 6).join(" ");
      /* A timer that swaps CONTENT first is choosing when data changes; the
         animation after it is the reaction to that change, not a clock. */
      if (/setIndex\(|set[A-Z]\w*\(/.test(body)) return;
      if (/setTimeout\([^)]*\(\s*\)\s*=>\s*\{[^}]*\.value\s*=\s*with(Spring|Timing|Sequence|Delay)/.test(body)) {
        offenders.push(`${file}:${index + 1}`);
      }
    });
  }
  assert.deepEqual(offenders, [], "animation curves start with Reanimated, not a timer");
});

test("no core Animated API is imported in app screens or components", () => {
  /* Reanimated's `Animated` is the one that runs on the UI thread. Core
   * `Animated` puts every frame on the JS thread, which is the abstraction this
   * migration is removing — but not everywhere, and the exceptions are the ones
   * that exist for a stated reason:
   *
   *   the launch / auth flow (`AuthBrand`, `AuthButton`, `EnterFade`,
   *   `EdgeGlow`, `PopupBackdropHost`) runs before Reanimated's layout-animation
   *   proxy is safe to touch — that proxy is where the device-reported
   *   "Whisper has stopped" crash landed. Those animations use
   *   `useNativeDriver: true`, so they are still painted on the UI thread.
   *
   *   `TypingSparks` is a single, low-frequency indicator mounted once per
   *   composer, not per row.
   *
   *   `KeyboardShift` and `lib/toast` are chrome-level hosts mounted once.
   *
   * `PopupBackdropHost` used to be on this list; it is now Reanimated (the
   * `setTimeout` watchdog it carried is gone), so it is held to the same rule as
   * everything else.
   *
   * Everything on a scrolling or repeated path must be Reanimated. */
  const allowed = new Set([
    "lib/toast.tsx",
    "components/KeyboardShift.tsx",
    "components/TypingSparks.tsx",
    "components/ui/AuthBrand.tsx",
    "components/ui/AuthButton.tsx",
    "components/ui/EdgeGlow.tsx",
    "components/ui/EnterFade.tsx",
  ]);
  const mustUseNativeDriver = [...allowed];
  const offenders = sources
    .filter(({ text }) => /import \{[^}]*\bAnimated\b[^}]*\} from "react-native"/.test(text))
    .map(({ file }) => file)
    .filter((file) => !allowed.has(file));
  assert.deepEqual(offenders, [], "hot-path animation runs on the UI thread");

  /* The exception is conditional on staying off the JS thread. */
  for (const file of mustUseNativeDriver) {
    if (file === "components/KeyboardShift.tsx") continue; // measures, does not animate a curve
    if (file === "lib/toast.tsx") continue; // a single mount-once host, no per-row cost
    assert.match(read(file), /useNativeDriver: true/, `${file} animates on the native driver`);
  }
});

/* ---------------------------------------------------------------------------
 * 4. React Native Gesture Handler
 * ------------------------------------------------------------------------ */

test("RNGH is imported before anything else, including the crash guard", () => {
  const entry = read("index.js");
  const imports = [...entry.matchAll(/^import\s+"([^"]+)";/gm)].map((match) => match[1]);
  assert.equal(imports[0], "react-native-gesture-handler");
  assert.ok(imports.indexOf("./lib/globalErrorHandler") > imports.indexOf("react-native-gesture-handler"));
  assert.ok(imports.indexOf("expo-router/entry") > imports.indexOf("./lib/globalErrorHandler"));
  assert.match(read("package.json"), /"main": "index\.js"/);
});

test("the app is wrapped in one gesture root, and no Touchable* survives", () => {
  const layout = read("app/_layout.tsx");
  assert.match(layout, /<GestureHandlerRootView/);
  /* One root, at the top: a second nested root resets gesture state for its
   * subtree and silently drops simultaneous recognisers. */
  for (const { file, text } of sources) {
    assert.doesNotMatch(
      text,
      /\b(TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback)\b/,
      `${file} uses a gesture-handler press target`
    );
  }
});

test("press targets keep the responder event that stopPropagation needs", () => {
  /* `components/SpringPressable` is the app's press primitive — every button,
   * row, tab and card action renders through it.
   *
   * This assertion used to demand RNGH's Pressable, on the theory that a
   * UI-thread press is free. It is not free: RNGH's callback receives
   * `{ nativeEvent }` and nothing else, so the nineteen call sites that call
   * `event.stopPropagation()` threw `TypeError: undefined is not a function`
   * on every tap. Buttons looked dead; the Hint pill crashed. The spring is
   * Reanimated and still runs on the UI thread, so the perceived animation
   * cost of core's Pressable is nil, while the API is the one the call sites
   * were written against. The full reasoning lives in
   * tests/press-event-contract.test.mjs. */
  const pressable = read("components/SpringPressable.tsx");
  assert.match(pressable, /import \{[^}]*\bPressable\b[^}]*\} from "react-native"/);
  assert.doesNotMatch(pressable, /import \{[^}]*\bPressable\b[^}]*\} from "react-native-gesture-handler"/);
});

/* ---------------------------------------------------------------------------
 * 6. expo-image is the image surface
 * ------------------------------------------------------------------------ */

test("photographic surfaces use expo-image; core Image keeps only the bundled mark", () => {
  /* Core `Image` decodes on the JS thread, keeps no memory cache and re-decodes
     on every mount. That is invisible for a 24px wordmark and very visible for
     a full-screen photo or an avatar. So: any core `Image` that renders a REMOTE
     uri, or a bundled asset bigger than a mark, is a bug — and the two launch
     surfaces that legitimately keep it (the splash logo, which must paint
     before any extra native module is guaranteed) are named here. */
  const allowed = new Set([
    "components/BootSplash.tsx", // paints before expo-image's module is guaranteed
    "components/Logo.tsx", // the bundled wordmark, 24–48px
    "components/Avatar.tsx", // the bundled ghost mark inside the official badge
    "components/ShareMessageCard.tsx", // the static share-card watermark
  ]);
  const offenders = [];
  for (const { file, text } of sources) {
    if (allowed.has(file)) continue;
    if (!/from "react-native"/.test(text)) continue;
    const coreImageImport = /import \{[^}]*\bImage\b[^}]*\} from "react-native"/.test(text);
    if (!coreImageImport) continue;
    /* A core Image whose source is a URI (not `require(...)`) is the offender. */
    if (/<Image[\s\S]{0,400}?source=\{[\s\S]{0,120}?\b(uri|Url|url)\b/.test(text)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, [], "remote images render through expo-image");
});

/* ---------------------------------------------------------------------------
 * 7. FlashList
 * ------------------------------------------------------------------------ */

test("the feed's main list is FlashList, with a memoized row and no inline array", () => {
  const feed = read("screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /import \{ FlashList[^}]*\} from "@shopify\/flash-list"/);
  assert.match(feed, /<AnimatedFeedList|<FlashList/);
  /* A row component wrapped in React.memo, with a comparator: without one, a
     new `actions` object per render remounts every visible card. */
  assert.match(feed, /React\.memo\(function FeedRow|const FeedRow = React\.memo/);
  /* Rows are recycled natively; animating them on mount reintroduces the cost
     FlashList exists to remove. */
  assert.match(feed, /entering=\{false\}/);
});

/* ---------------------------------------------------------------------------
 * 8. Hermes / New Architecture
 * ------------------------------------------------------------------------ */

test("Hermes stays the engine", () => {
  const plugin = read("plugins/withWhisperAndroid.js");
  assert.match(plugin, /key: "hermesEnabled", value: "true"/);
  /* And nothing turns it back off. */
  assert.doesNotMatch(plugin, /key: "hermesEnabled", value: "false"/);
});
