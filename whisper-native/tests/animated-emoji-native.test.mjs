import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const React = require("react");
const Renderer = require("react-test-renderer");
globalThis.__DEV__ = false;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/**
 * THE NATIVE RENDERER, ON THE UI THREAD IT ACTUALLY RUNS ON.
 *
 * A recycling list is the whole difficulty of this feature on Android, and it
 * is a difficulty the web does not share: cells are reused, so "animate on
 * mount" would fire when a message scrolls back into view, when a reaction
 * lands, when the keyboard opens, and when the realtime echo swaps the row's id
 * underneath it. Playback is therefore driven by viewport visibility and gated
 * by the shared controller — the same one the web row competes with — while
 * every frame stays a Reanimated worklet.
 *
 * The real component, the real shared engine and the real `EmojiPulse` are
 * loaded here (they are plain `require`s, so nested imports share one cached
 * instance, exactly as in the app); only the platform boundaries —
 * react-native, Reanimated, react-native-svg, the preference store — are
 * substituted. What that buys is the ability to assert the claims that matter:
 * the glyph is still a `Text` node holding the payload the sender wrote; the
 * curve ends where it began, so an interrupted or recycled row is never frozen
 * mid-shrug; a row that merely re-renders stays still; offscreen means stopped;
 * touches reach the row underneath the animation; and the preference off costs
 * no animation machinery at all.
 */

/* Registers the `.ts`/`.tsx` require hooks and the `@/` alias. */
require("./helpers/load-tsx.cjs");

const chatEmoji = require(path.resolve(here, "../../shared/chatEmoji.ts"));
const engine = require(path.resolve(here, "../../shared/animatedEmoji.ts"));

/* A Reanimated harness whose hooks are visible: `withTiming` records what was
   scheduled and resolves to its target, and every `useAnimatedStyle` /
   `useAnimatedProps` worklet is captured so a test can drive `progress` and read
   the transform the UI thread would have produced. */
const sharedValues = [];
const styleFns = [];
const propsFns = [];
const timings = [];
const motion = { reduced: false };
const preference = { enabled: true };
const appState = { listeners: [] };

const reactNative = {
  View: "View",
  Text: "Text",
  AppState: {
    addEventListener: (_name, handler) => {
      appState.listeners.push(handler);
      return {
        remove() {
          const index = appState.listeners.indexOf(handler);
          if (index >= 0) appState.listeners.splice(index, 1);
        },
      };
    },
  },
  StyleSheet: { create: (styles) => styles, flatten: (style) => style },
  Platform: { OS: "android", select: (choices) => choices.android ?? choices.default },
  useWindowDimensions: () => ({ width: 390, height: 800 }),
};
const reanimated = {
  __esModule: true,
  default: {
    View: "Animated.View",
    Text: "Animated.Text",
    /* A distinct wrapper component: "the platform can animate SVG props" is
       what the module checks before it mounts a particle layer at all. */
    createAnimatedComponent: (Component) => {
      const Wrapper = (props) => React.createElement(Component, props);
      Wrapper.displayName = "AnimatedNode";
      return Wrapper;
    },
  },
  Easing: { out: (fn) => fn, cubic: (value) => value },
  useSharedValue: (initial) => {
    const value = { value: initial };
    sharedValues.push(value);
    return value;
  },
  useAnimatedStyle: (fn) => {
    styleFns.push(fn);
    return fn();
  },
  useAnimatedProps: (fn) => {
    propsFns.push(fn);
    return { compute: fn };
  },
  useReducedMotion: () => motion.reduced,
  withTiming: (toValue, config) => {
    timings.push({ toValue, config });
    return toValue;
  },
  /* The ordinary pulse, which the still rows fall back to, sequences its own
     motion. Resolving to the first step keeps that fallback renderable. */
  withSequence: (...steps) => steps[0],
  cancelAnimation: (value) => {
    value.value = 0;
  },
  interpolate: (value, input, output) => {
    if (value <= input[0]) return output[0];
    if (value >= input[input.length - 1]) return output[output.length - 1];
    for (let i = 1; i < input.length; i++) {
      if (value <= input[i]) {
        const span = input[i] - input[i - 1] || 1;
        return output[i - 1] + (output[i] - output[i - 1]) * ((value - input[i - 1]) / span);
      }
    }
    return output[output.length - 1];
  },
  Extrapolation: { CLAMP: "clamp", EXTEND: "extend", IDENTITY: "identity" },
};
const svg = { __esModule: true };
for (const tag of ["Svg", "Circle", "Ellipse", "G", "Line", "Path", "Rect"]) svg[tag] = tag;
/* The default export is the root `Svg` element; without it, a component that
   writes `import Svg, { Path } from "react-native-svg"` renders undefined. */
svg.default = svg.Svg;

const mocks = {
  react: React,
  "react-native": reactNative,
  "react-native-reanimated": reanimated,
  "react-native-svg": svg,
  "@/lib/animatedEmojiPreference": {
    animatedEmojisEnabled: () => preference.enabled,
    animatedEmojiReducedMotion: () => motion.reduced,
    loadAnimatedEmojiPreference: async () => {},
    setAnimatedEmojisEnabled: (value) => {
      preference.enabled = value;
    },
  },
};

/* The burst's one timer is owned by the row and must die with it: a stranded
   timeout in a recycled list is how a chat animates a message that is no longer
   there. Timers are counted while a harness is being driven, so the ledger means
   what it says. */
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
let nextTimerId = 0;
let activeLedger = null;
globalThis.setTimeout = (fn, ms, ...args) => {
  const id = ++nextTimerId;
  const ledger = activeLedger;
  if (ledger) ledger.add(id);
  realSetTimeout(() => {
    if (ledger) ledger.delete(id);
    fn();
  }, ms, ...args);
  return id;
};
globalThis.clearTimeout = (id) => {
  if (activeLedger) activeLedger.delete(id);
  realClearTimeout(id);
};

const loaded = withMocks(mocks, () => {
  const pulse = require(path.resolve(here, "../components/chat/EmojiPulse.tsx"));
  const message = require(path.resolve(here, "../components/chat/AnimatedEmojiMessage.tsx"));
  return {
    ChatEmojiContext: pulse.ChatEmojiContext,
    EmojiPulse: pulse.EmojiPulse,
    AnimatedEmojiMessage: message.default,
  };
});

function withMocks(map, run) {
  const original = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (Object.hasOwn(map, request)) return map[request];
    return original.call(this, request, parent, isMain);
  };
  try {
    return run();
  } finally {
    Module._load = original;
  }
}

function createHarness(t, options = {}) {
  const { enabled = true, reduced = false, active = true } = options;
  preference.enabled = enabled;
  motion.reduced = reduced;
  /* Fresh eyes on shared state: the ledger and the recorded worklets are reset,
     and the controller starts quiet, so no test inherits another's burst. */
  sharedValues.length = 0;
  styleFns.length = 0;
  propsFns.length = 0;
  timings.length = 0;
  appState.listeners.length = 0;
  engine.animatedEmojiController.stopAll();

  /* One visibility store per harness, fed exactly as the screen feeds the real
     one from FlatList's `onViewableItemsChanged`. */
  const visibility = chatEmoji.createMessageVisibility();
  const contextValue = { visibility, active };
  const timers = new Set();
  let rendered = null;

  async function mount(props) {
    const Wrapper = () =>
      React.createElement(
        loaded.ChatEmojiContext.Provider,
        { value: contextValue },
        React.createElement(loaded.AnimatedEmojiMessage, props),
      );
    activeLedger = timers;
    try {
      await Renderer.act(async () => {
        rendered = Renderer.create(React.createElement(Wrapper));
      });
    } finally {
      activeLedger = null;
    }
    return rendered.root;
  }
  async function unmount() {
    activeLedger = timers;
    try {
      await Renderer.act(async () => rendered?.unmount());
      rendered = null;
    } finally {
      activeLedger = null;
    }
  }
  async function drive(keys) {
    activeLedger = timers;
    try {
      await Renderer.act(async () => visibility.update(keys));
    } finally {
      activeLedger = null;
    }
  }
  const wait = (ms) => new Promise((done) => realSetTimeout(done, ms));
  /* Let the burst's own timer run, with the ledger active so the timer leaves
     it when it fires rather than counting as something stranded. */
  async function settleTimers(ms) {
    activeLedger = timers;
    try {
      await Renderer.act(async () => {
        await wait(ms);
      });
    } finally {
      activeLedger = null;
    }
  }

  t.after(async () => {
    await unmount();
  });

  return {
    engine,
    mount,
    unmount,
    show: (key) => drive([key]),
    hideAll: () => drive([]),
    settleTimers,
    wait,
    timers,
    sharedValues,
    styleFns,
    propsFns,
    timings,
    background: () => {
      for (const listener of appState.listeners) listener("background");
    },
    stats: () => ({ outstandingTimers: timers.size, appStateListeners: appState.listeners.length }),
  };
}

const textsOf = (root) => {
  if (!root) return [];
  try {
    return root.findAllByType("Text").map((node) => [].concat(node.props.children ?? [])).flat();
  } catch {
    return [];
  }
};
const countType = (root, type) => {
  if (!root) return 0;
  try {
    return root.findAll((node) => node.type === type).length;
  } catch {
    return 0;
  }
};
const progressAll = (h, value) => {
  for (const shared of h.sharedValues) shared.value = value;
};

/* -------------------------------- the tests -------------------------------- */

test("a laughing emoji is scheduled as one finite native burst of its own length", async (t) => {
  const h = createHarness(t);
  const spec = h.engine.getEmojiAnimationSpec("😂");
  await h.mount({ text: "😂", messageKey: "native-curve" });
  assert.equal(h.timings.length, 0, "nothing runs while the row is off screen");
  assert.equal(h.engine.animatedEmojiController.activeCount(), 0);

  await h.show("native-curve");
  assert.equal(h.timings.length, 1, "arrival in the viewport starts exactly one burst");
  assert.equal(h.timings[0].toValue, 1);
  assert.equal(h.timings[0].config.duration, spec.durationMs, "the authored duration, not a constant");
  assert.equal(h.engine.animatedEmojiController.isPlaying("native-curve"), true);

  /* The worklet maps progress onto the spec's channels. Both ends must be the
     identity: a row unmounted mid-burst, or recycled for another message, would
     otherwise freeze a face halfway through a shrug. */
  const progress = h.sharedValues[0];
  const styleFn = h.styleFns[0];
  progress.value = 0;
  const atRest = styleFn().transform;
  progress.value = 1;
  const atEnd = styleFn().transform;
  for (const frame of [atRest, atEnd]) {
    assert.deepEqual(
      frame.map((step) => Object.values(step)[0]),
      [0, 0, "0deg", 1, 1],
      "the curve must start and finish at rest",
    );
  }
  progress.value = 0.36;
  const mid = styleFn().transform;
  assert.ok(
    mid.some((step) => {
      const value = Object.values(step)[0];
      return value !== 0 && value !== "0deg" && value !== 1;
    }),
    "and moves in between",
  );

  await h.settleTimers(spec.durationMs + 120);
  assert.equal(h.engine.animatedEmojiController.isPlaying("native-curve"), false, "a settled burst frees its slot");
  assert.equal(h.stats().outstandingTimers, 0, "and its timer fired rather than lingering");
  await h.unmount();
});

test("the glyph stays a Text node with the exact payload, modifiers included", async (t) => {
  const h = createHarness(t);
  const root = await h.mount({ text: "👍🏽", messageKey: "native-payload" });
  await h.show("native-payload");
  const texts = textsOf(root);
  assert.ok(texts.includes("👍🏽"), "selectable, searchable, read as sent");
  assert.ok(!texts.includes("👍"), "the skin-tone modifier is never dropped for the reader's sake");
});

test("a recycled or re-rendered row does not replay, a scroll-back does", async (t) => {
  const h = createHarness(t);
  await h.mount({ text: "🥳", messageKey: "native-recycle" });
  await h.show("native-recycle");
  assert.equal(h.timings.length, 1, "the first arrival plays");
  /* A provider value change — the motion flag, a reaction landing, the keyboard
     inset — re-renders the row while it stays visible. Nothing may restart. */
  await h.settleTimers(5);
  assert.equal(h.timings.length, 1, "a rerender is not a revisit");
  await h.hideAll();
  assert.equal(h.engine.animatedEmojiController.isPlaying("native-recycle"), false, "offscreen stops");
  await h.show("native-recycle");
  assert.equal(h.timings.length, 2, "scrolling back to it on purpose replays it");
});

test("the particle layer is bounded, native-driven, and never in the way of a touch", async (t) => {
  const h = createHarness(t);
  const spec = h.engine.getEmojiAnimationSpec("🎉");
  const root = await h.mount({ text: "🎉", messageKey: "native-layer" });
  await h.show("native-layer");
  const expected = spec.effects.reduce((total, effect) => total + effect.count, 0);
  assert.equal(countType(root, "G"), expected, "one node per particle, and no more");
  assert.ok(expected <= 12, "the burst stays inside the compositor-layer budget");
  assert.equal(h.propsFns.length, expected, "each particle is driven by its own animated props");
  progressAll(h, 0.25);
  for (const fn of h.propsFns) {
    const props = fn();
    assert.deepEqual(Object.keys(props).sort(), ["opacity", "transform"], "opacity and transform, never a layout property");
  }
  /* Touch passthrough is correctness, not polish: the long-press menu, the
     reply swipe and text selection all live on the row underneath. */
  assert.equal(root.findAll((node) => node.props.pointerEvents === "box-none").length, 1, "the stage is not a target");
  assert.ok(
    root.findAll((node) => node.props.pointerEvents === "none").length >= 2,
    "glyphs and the particle layer let every touch reach the row",
  );
});

test("the preference off costs no animation machinery, not just no motion", async (t) => {
  const h = createHarness(t, { enabled: false });
  const before = h.engine.animatedEmojiController.entryCount();
  const root = await h.mount({ text: "😂", messageKey: "native-off" });
  await h.show("native-off");
  /* The still row is not a silent row: the ordinary pulse it has always had
     still runs. What must be absent is the engine's own burst — a burst is
     900ms or longer, the pulse's steps are 240ms or shorter. */
  assert.ok(h.timings.every(({ config }) => config.duration <= 240), "no emoji burst is scheduled");
  assert.equal(h.propsFns.length, 0, "no particle props");
  assert.equal(h.engine.animatedEmojiController.entryCount(), before, "no controller registration");
  assert.equal(countType(root, "Svg"), 0, "no SVG layer mounted");
  assert.ok(textsOf(root).includes("😂"), "the still glyph is the row it always was");
  assert.equal(
    root.findAll((node) => node.type === loaded.EmojiPulse).length,
    1,
    "and it is the ordinary pulse that carries it",
  );
});

test("a presentational menu row never animates", async (t) => {
  const h = createHarness(t);
  const root = await h.mount({ text: "😂", messageKey: "native-preview", animate: false });
  await h.show("native-preview");
  assert.equal(h.timings.length, 0, "the long-press preview is a still frame");
  assert.equal(h.engine.animatedEmojiController.isPlaying("native-preview"), false);
  assert.ok(root.findAll((node) => node.props.disabled === true).length >= 1, "and it tells the pulse so too");
});

test("reduced motion: a sob stays still, a laugh softens instead of stopping dead", async (t) => {
  const sobbing = createHarness(t, { reduced: true });
  const sobRoot = await sobbing.mount({ text: "😭", messageKey: "native-reduced-static" });
  await sobbing.show("native-reduced-static");
  assert.equal(sobbing.timings.length, 0, "the faces that read badly in motion do not move at all");
  assert.equal(countType(sobRoot, "Svg"), 0);
  assert.ok(textsOf(sobRoot).includes("😭"), "and the payload is untouched");

  /* A different harness for the second half: the reduced-motion flag is read at
     render time, and each row's own spec decides what "softened" means. */
  const spec = engine.getEmojiAnimationSpec("😂");
  const laughing = createHarness(t, { reduced: true });
  const root = await laughing.mount({ text: "😂", messageKey: "native-reduced-gentle" });
  await laughing.show("native-reduced-gentle");
  assert.equal(laughing.timings.length, 1);
  assert.ok(laughing.timings[0].config.duration > spec.durationMs, "softer means slower");
  assert.equal(countType(root, "G"), 1, "one particle, not a burst");
  progressAll(laughing, 0.5);
  const mid = laughing.styleFns[laughing.styleFns.length - 1]().transform;
  assert.equal(mid[2].rotate, "0deg", "and no rotation in the softened curve");
  await laughing.settleTimers(spec.durationMs + 200);
});

test("a backgrounded app stops the engine", async (t) => {
  const h = createHarness(t);
  await h.mount({ text: "🤣", messageKey: "native-background" });
  await h.show("native-background");
  assert.equal(h.engine.animatedEmojiController.isPlaying("native-background"), true);
  h.background();
  assert.equal(h.engine.animatedEmojiController.isPlaying("native-background"), false, "no frames burn where nobody can see them");
});
