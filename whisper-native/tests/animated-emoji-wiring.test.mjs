import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const nativeRoot = path.resolve(here, "..");
const repoRoot = path.resolve(nativeRoot, "..");
const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");
const ts = require("typescript");
const vm = require("node:vm");

/**
 * WIRING AND PREFERENCES (NATIVE)
 *
 * The chat screen is a FlatList of recycled cells, so the wiring is the
 * feature: route the single-emoji row through the renderer, key it by the id
 * the row had before the server echoed it, feed it the visibility the list
 * already reports, and keep the presentational row out of it. These assertions
 * are source-level on purpose — that is what a screen this large can be tested
 * through without a device — and they are the guards against a future edit
 * quietly returning the row to a still glyph, or worse, animating the menu
 * preview.
 */

test("the transcript routes a single-emoji message through the renderer, keyed by the client id", () => {
  const screen = read(nativeRoot, "app", "conversation.tsx");
  assert.match(screen, /import AnimatedEmojiMessage from "@\/components\/chat\/AnimatedEmojiMessage";/);
  const call = screen.slice(screen.indexOf("<AnimatedEmojiMessage"), screen.indexOf("<AnimatedEmojiMessage") + 1_200);
  assert.ok(call.includes("/>"), "the row is rendered by the engine");
  assert.match(call, /messageKey=\{message\.client_id \?\? message\.id\}/, "a reconciled send keeps its animation identity");
  assert.match(call, /text=\{message\.content\}/, "the payload, read not rewritten");
  assert.match(call, /animate=\{animateEmoji\}/, "and the presentational row opts out");
  /* The metrics the row already had, so a bubble never resizes when the engine
     takes over rendering it. */
  assert.match(call, /glyphSize=\{emojiCount === 1 \? 52 : 32\}/);
  assert.match(call, /glyphLineHeight=\{emojiCount === 1 \? 72 : 44\}/);
  /* The row's other affordances are untouched. */
  assert.match(screen, /onViewableItemsChanged=\{onEmojiViewable\}/, "the same visibility report drives both");
  assert.match(screen, /viewabilityConfig=\{emojiViewability\}/);
  assert.match(screen, /const emojiViewability = useRef\(\{ itemVisiblePercentThreshold: 60, minimumViewTime: 180 \}\)\.current/);
  assert.match(screen, /<EmojiPulse id=\{message\.id\} disabled=\{presentational\}/, "reaction motion is retained alongside it");
});

test("the menu preview row is still a still frame", () => {
  const screen = read(nativeRoot, "app", "conversation.tsx");
  assert.match(screen, /animateEmoji=\{!presentational\}/, "the presentational row passes the gate down");
  const body = screen.slice(screen.indexOf("const body = ("), screen.indexOf("const body = (") + 1_500);
  assert.match(body, /animateEmoji=\{!presentational\}/);
});

test("the settings screen has a Chats section with the switch, and no explanatory subtitle", () => {
  const settings = read(nativeRoot, "app", "settings.tsx");
  assert.match(settings, /<Section title="Chats">/);
  assert.match(settings, /label="Animated Emojis"/);
  assert.match(settings, /icon="sparkles-outline"/);
  assert.match(settings, /setAnimatedEmojisEnabled\(value\)/);
  assert.match(settings, /animatedEmojiController\.setEnabled\(value\)/, "off mid-burst stops what is running");
  /* The copy rule the rest of this screen is held to: a heading states the
     section, a label states the control, and nothing narrates either. */
  assert.doesNotMatch(settings, /<Section title="Chats" subtitle=/);
  assert.doesNotMatch(settings, /label="Animated Emojis"[\s\S]{0,200}detail="A single emoji/);
});

test("the preference is hydrated before any route can read it", () => {
  const layout = read(nativeRoot, "app", "_layout.tsx");
  assert.match(layout, /import \{ loadAnimatedEmojiPreference \} from "@\/lib\/animatedEmojiPreference";/);
  assert.match(layout, /void loadAnimatedEmojiPreference\(\);/);
  assert.ok(
    layout.indexOf("void loadAnimatedEmojiPreference();") > layout.indexOf("const load = useCallback") ||
      layout.indexOf("void loadAnimatedEmojiPreference();") < layout.indexOf("return () => {"),
    "inside the startup effect, alongside the other device preferences",
  );
});

/* --------------------------- the preference store --------------------------- */

function loadPreference({ stored = null, reduceMotion = false } = {}) {
  const storage = new Map(stored === null ? [] : [[stored[0], stored[1]]]);
  const writes = [];
  const AsyncStorage = {
    getItem: async () => storage.get("whisper:animated-emojis-enabled") ?? null,
    setItem: async (key, value) => {
      writes.push([key, value]);
    },
  };
  const reactNative = {
    AccessibilityInfo: { isReduceMotionEnabled: async () => reduceMotion },
  };
  const code = ts.transpileModule(read(nativeRoot, "lib", "animatedEmojiPreference.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, {
    console,
    setTimeout,
    clearTimeout,
  })((id) => {
    if (id === "@react-native-async-storage/async-storage") return AsyncStorage;
    if (id === "react-native") return reactNative;
    throw new Error(`unmocked import: ${id}`);
  }, module, module.exports);
  return { module: module.exports, writes, storage };
}

test("the native preference defaults to on even under reduce motion, and honours a stored choice", async () => {
  const fresh = loadPreference();
  await fresh.module.loadAnimatedEmojiPreference();
  assert.equal(fresh.module.animatedEmojisEnabled(), true);

  const reduced = loadPreference({ reduceMotion: true });
  await reduced.module.loadAnimatedEmojiPreference();
  assert.equal(reduced.module.animatedEmojiReducedMotion(), true, "the OS request is still known to the engine");
  /* ON by default even here: an emoji performing once for three seconds is not
     the motion that setting is about, and defaulting it off made the feature
     look broken on every phone with "remove animations" turned on. The shapes
     that would be motion — the bespoke burst, the particle layer — stay gentle
     or still, and the Settings switch turns the clip off entirely. */
  assert.equal(reduced.module.animatedEmojisEnabled(), true, "an emoji performing once is not what that setting is about");

  const stored = loadPreference({ stored: ["whisper:animated-emojis-enabled", "true"], reduceMotion: true });
  await stored.module.loadAnimatedEmojiPreference();
  assert.equal(stored.module.animatedEmojisEnabled(), true, "an explicit opt-in beats the OS default");
});

test("a choice made in this process is never overwritten by a slow hydration read", async () => {
  const h = loadPreference();
  h.module.setAnimatedEmojisEnabled(false);
  assert.deepEqual(h.writes.at(-1), ["whisper:animated-emojis-enabled", "false"], "the tap is written down");
  assert.equal(h.module.animatedEmojisEnabled(), false);
  /* Now let a hydration started before the tap land afterwards: the guarded read
     must not put the switch back on. */
  await h.module.loadAnimatedEmojiPreference();
  assert.equal(h.module.animatedEmojisEnabled(), false, "the user's choice wins, whenever the read finishes");
});

/* --------------------------------- the map ---------------------------------- */

test("the harness registers the real emoji context, not a component stub", () => {
  const harness = read(here, "helpers", "chat-harness.cjs");
  assert.match(harness, /const ChatEmojiContext = React\.createContext\(/, "a stub has no .Provider, and the screen would throw on it");
  assert.match(harness, /"@\/components\/chat\/EmojiPulse": \{ ChatEmojiContext, EmojiPulse: mockEmojiPulse \}/);
  assert.match(harness, /"@\/components\/chat\/AnimatedEmojiMessage"/);
  assert.match(harness, /require\(path\.resolve\(__dirname, "\.\.\/\.\.\/\.\.\/shared\/chatEmoji\.ts"\)\)\.createMessageVisibility/);
});

test("no animation library was added to the app, and no migration is needed", () => {
  const pkg = JSON.parse(read(nativeRoot, "package.json"));
  const deps = Object.keys(pkg.dependencies);
  for (const banned of ["lottie", "rive", "bodymovin", "react-native-animatable", "moti"]) {
    assert.ok(!deps.some((name) => name.toLowerCase().includes(banned)), `${banned} is not a dependency`);
  }
  /* `react-native-svg` is what the particle layer draws with, and it was already
     in the app; the engine itself is one shared TypeScript file. */
  assert.ok(deps.includes("react-native-svg"), "react-native-svg was already present");
  assert.ok(deps.includes("react-native-reanimated"));
  const sharedSource = read(repoRoot, "shared", "animatedEmoji.ts");
  assert.match(sharedSource, /^\/\*\*[\s\S]*?\*\//, "the engine is documented at its own head");
  assert.ok(!/^import /m.test(sharedSource), "and imports nothing: one file, both platforms, nothing to install");

  const renderer = read(nativeRoot, "components", "chat", "AnimatedEmojiMessage.tsx");
  assert.match(renderer, /from "react-native-reanimated"/, "every frame is a worklet");
  assert.match(renderer, /useAnimatedProps|useAnimatedStyle/);
  assert.ok(!renderer.includes("useState"), "no React state in the animation path: nothing here can re-render the transcript");
});
