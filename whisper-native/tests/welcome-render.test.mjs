import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as geometry from "../lib/splashLayout.ts";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function harness(options = {}) {
  const env = {
    visible: false,
    reduced: false,
    ready: 0,
    timings: [],
    cancels: 0,
    vibration: [],
    onboarded: 0,
    replacements: [],
    pushes: [],
    replaceThrows: false,
    pushThrows: false,
    ...options,
  };
  const shared = [];
  const reanimated = {
    __esModule: true,
    default: { View: "AnimatedView" },
    Easing: { linear: "linear" },
    useSharedValue: (value) => {
      const ref = React.useRef(null);
      if (!ref.current) { ref.current = { value }; shared.push(ref.current); }
      return ref.current;
    },
    useAnimatedStyle: (callback) => callback(),
    withTiming: (value, config) => { env.timings.push({ value, config }); return value; },
    withRepeat: (value) => value,
    cancelAnimation: () => { env.cancels++; },
  };
  const Onboarding = loadTsx(fileURLToPath(new URL("../app/(auth)/onboarding.tsx", import.meta.url)), {
    "expo-image": { Image: "Image" },
    "expo-linear-gradient": { LinearGradient: "LinearGradient" },
    "expo-router": { router: {
      replace: (path) => { env.replacements.push(path); if (env.replaceThrows) throw Error("replace failed"); },
      push: (path) => { env.pushes.push(path); if (env.pushThrows) throw Error("push failed"); },
    } },
    "expo-status-bar": { StatusBar: "StatusBar" },
    "react-native": {
      View: "View", Text: "Text", Pressable: "Pressable",
      StyleSheet: { create: (styles) => styles },
      useWindowDimensions: () => ({ width: 360, height: 746 }),
    },
    "react-native-reanimated": reanimated,
    "@/components/ui/useReducedMotion": { useReducedMotion: () => env.reduced },
    "@/constants/routes": { ROUTES: { SIGNUP: "/signup" } },
    "@/lib/firstRun": { markOnboarded: async () => { env.onboarded++; } },
    "@/lib/haptics": { vibrate: (intent) => env.vibration.push(intent) },
    "@/lib/splashLayout": geometry,
    "@/lib/WelcomeArtworkReady": { useWelcomeArtwork: () => ({
      reportReady: report, visible: env.visible,
    }) },
    "@/lib/useObserveScreenReady": { useObserveScreenReady: () => {} },
    "../../assets/welcome-base.webp": "base",
    "../../assets/welcome-orbit.webp": "orbit",
    "../../assets/welcome-fallback.jpg": "fallback",
  }).default;
  // Keep the callback identity stable, as it is in the real root provider.
  function report() { env.ready++; }
  const element = () => React.createElement(Onboarding);
  const onLayout = (rendered) => rendered.root.findAllByType("View")[0].props.onLayout({
    nativeEvent: { layout: { width: 360, height: 746 } },
  });
  const image = (rendered, source) => rendered.root.findAllByType("Image").find((node) => node.props.source === source);
  return { env, shared, element, onLayout, image };
}

async function withMounted(h, body) {
  // React 19 prints a deprecation warning for its own test renderer; do not let
  // that warning bury actual failed assertions in the project test output.
  const originalError = console.error;
  console.error = (...args) => {
    if (String(args[0]).includes("react-test-renderer is deprecated")) return;
    originalError(...args);
  };
  let rendered;
  try {
    await Renderer.act(async () => { rendered = Renderer.create(h.element()); });
    await body(rendered);
  } finally {
    if (rendered) await Renderer.act(async () => { rendered.unmount(); });
    console.error = originalError;
  }
}

test("original artwork loads completely before reveal, holding the screenshot angle until visible", async () => {
  const h = harness();
  await withMounted(h, async (rendered) => {
    const base = h.image(rendered, "base");
    const orbit = h.image(rendered, "orbit");
    assert.ok(base && orbit);
    for (const layer of [base, orbit]) {
      assert.equal(layer.props.contentFit, "contain");
      assert.equal(layer.props.allowDownscaling, true);
      assert.equal(layer.props.enforceEarlyResizing, true);
      assert.equal(layer.props.transition, 0);
      assert.equal(typeof layer.props.onDisplay, "function");
      assert.equal(layer.props.onLoad, undefined, "loading alone must not reveal a not-yet-displayed view");
    }
    const art = geometry.containArtwork(360, 746, 1576, 3264);
    assert.deepEqual(base.props.style[1], { left: art.x, top: art.y, width: art.width, height: art.height });
    const orbitContainer = rendered.root.findAllByType("View")[1];
    assert.deepEqual(orbitContainer.props.style[1], geometry.imageRegion(art, geometry.WELCOME_ORBIT));
    const rotating = rendered.root.findByType("AnimatedView");
    assert.deepEqual(rotating.props.style[1].transform, [{ rotate: "61deg" }]);
    assert.match(base.props.accessibilityLabel, /Whisper\. Welcome to Whisper/);
    assert.equal(orbit.props.accessible, false);
    assert.equal(h.shared[0].value, 61);
    assert.equal(h.env.timings.length, 0, "no unseen orbit while splash is showing");
    assert.equal(h.env.ready, 0);
    await Renderer.act(async () => { base.props.onDisplay(); });
    await Renderer.act(async () => { h.onLayout(rendered); });
    assert.equal(h.env.ready, 0, "one displayed layer is not a complete welcome screen");
    await Renderer.act(async () => { orbit.props.onDisplay(); });
    assert.equal(h.env.ready, 1, "layout and both displayed layers report ready even while still behind splash");
    await Renderer.act(async () => { h.onLayout(rendered); });
    assert.equal(h.env.ready, 1, "readiness is reported only once");

    h.env.visible = true;
    await Renderer.act(async () => { rendered.update(h.element()); });
    assert.deepEqual(h.env.timings, [{ value: 421, config: { duration: 64_000, easing: "linear" } }]);
  });
});

test("displayed images wait for a nonzero measured layout before signaling", async () => {
  const h = harness();
  await withMounted(h, async (rendered) => {
    const root = rendered.root.findAllByType("View")[0];
    await Renderer.act(async () => {
      root.props.onLayout({ nativeEvent: { layout: { width: 0, height: 0 } } });
      h.image(rendered, "base").props.onDisplay();
      h.image(rendered, "orbit").props.onDisplay();
    });
    assert.equal(h.env.ready, 0);
    await Renderer.act(async () => { h.onLayout(rendered); });
    assert.equal(h.env.ready, 1);
  });
});

test("a base error followed by a fallback error immediately exposes the emergency screen", async () => {
  const h = harness();
  await withMounted(h, async (rendered) => {
    await Renderer.act(async () => { h.onLayout(rendered); h.image(rendered, "base").props.onError(); });
    assert.ok(h.image(rendered, "fallback"));
    await Renderer.act(async () => { h.image(rendered, "fallback").props.onError(); });
    assert.equal(h.env.ready, 1);
    assert.equal(rendered.root.findByType("Pressable").props.accessibilityLabel, "Start");
  });
});

test("reduced motion preserves the reference angle without starting the orbit", async () => {
  const h = harness({ visible: true, reduced: true });
  await withMounted(h, async () => {
    assert.equal(h.shared[0].value, 61);
    assert.equal(h.env.timings.length, 0);
  });
});

test("Start covers the entire painted pill, gives feedback and cannot stack navigation", async () => {
  const h = harness();
  await withMounted(h, async (rendered) => {
    const start = rendered.root.findByType("Pressable");
    assert.equal(start.props.accessibilityRole, "button");
    assert.equal(start.props.accessibilityLabel, "Start");
    const art = geometry.containArtwork(360, 746, 1576, 3264);
    const actual = Object.assign({}, ...start.props.style({ pressed: false }).flat(Infinity).filter(Boolean));
    const painted = geometry.imageRegion(art, { x: 246, y: 2671, width: 1087, height: 218 });
    assert.ok(actual.left <= painted.left && actual.left + actual.width >= painted.left + painted.width);
    assert.ok(actual.top <= painted.top && actual.top + actual.height >= painted.top + painted.height);
    assert.ok(start.props.style({ pressed: true }).flat(Infinity).some((style) => style?.backgroundColor), "press visibly highlights the button");
    await Renderer.act(async () => { start.props.onPress(); start.props.onPress(); });
    assert.deepEqual(h.env.replacements, ["/signup"]);
    assert.deepEqual(h.env.pushes, []);
    assert.deepEqual(h.env.vibration, ["tap"]);
    assert.equal(h.env.onboarded, 1);
  });
});

test("navigation falls back to push and permits a retry if both router methods throw", async () => {
  const h = harness({ replaceThrows: true, pushThrows: true });
  await withMounted(h, async (rendered) => {
    const start = rendered.root.findByType("Pressable");
    await Renderer.act(async () => { start.props.onPress(); });
    assert.deepEqual(h.env.replacements, ["/signup"]);
    assert.deepEqual(h.env.pushes, ["/signup"]);
    h.env.pushThrows = false;
    await Renderer.act(async () => { start.props.onPress(); start.props.onPress(); });
    assert.deepEqual(h.env.replacements, ["/signup", "/signup"]);
    assert.deepEqual(h.env.pushes, ["/signup", "/signup"]);
  });
});

test("failed layer loads the complete reference fallback and failed fallback leaves Start usable", async () => {
  const h = harness();
  await withMounted(h, async (rendered) => {
    await Renderer.act(async () => { h.onLayout(rendered); h.image(rendered, "orbit").props.onError(); });
    assert.equal(h.env.ready, 0);
    assert.equal(h.image(rendered, "base"), undefined);
    assert.equal(h.image(rendered, "orbit"), undefined);
    assert.ok(h.image(rendered, "fallback"));
    await Renderer.act(async () => { h.image(rendered, "fallback").props.onDisplay(); });
    assert.equal(h.env.ready, 1);
    assert.match(h.image(rendered, "fallback").props.accessibilityLabel, /Welcome to Whisper/);
    await Renderer.act(async () => { h.image(rendered, "fallback").props.onError(); });
    assert.equal(rendered.root.findAllByType("Image").length, 0);
    assert.equal(rendered.root.findAllByType("LinearGradient").length, 1);
    assert.equal(h.env.ready, 1);
    await Renderer.act(async () => { rendered.root.findByType("Pressable").props.onPress(); });
    assert.deepEqual(h.env.replacements, ["/signup"]);
  });
});

test("silent decoder failures are bounded and fail open to an accessible Start", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness();
  await withMounted(h, async (rendered) => {
    await Renderer.act(async () => { h.onLayout(rendered); });
    await Renderer.act(async () => { t.mock.timers.tick(2_000); });
    assert.ok(h.image(rendered, "fallback"), "stalled layers get one complete fallback");
    assert.equal(h.env.ready, 0);
    await Renderer.act(async () => { t.mock.timers.tick(1_500); });
    assert.equal(rendered.root.findAllByType("Image").length, 0, "stalled fallback fails open");
    assert.equal(h.env.ready, 1);
    assert.equal(rendered.root.findByType("Pressable").props.accessibilityLabel, "Start");
  });
});
