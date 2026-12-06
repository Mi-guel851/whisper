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
    /* `Platform.select` is here because the screen reaches the design tokens
       (via the theme module) and those resolve a shadow per platform at module
       scope. A mock that omits it fails the *test's* own stub, not the app. */
    "react-native": {
      View: "View", Text: "Text", Pressable: "Pressable",
      StyleSheet: { create: (styles) => styles, flatten: (style) => style },
      Platform: { OS: "android", select: (options) => options.android ?? options.default },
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
    "../../assets/welcome-dark.webp": "base",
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

test("dark artwork waits for display and measured layout before revealing startup", async () => {
 const h = harness(); await withMounted(h, async rendered => {
  const image = h.image(rendered, "base");
  assert.equal(image.props.allowDownscaling, true); assert.equal(image.props.enforceEarlyResizing, true);
  assert.equal(image.props.contentFit, "contain"); assert.equal(image.props.transition, 0);
  assert.equal(rendered.root.findByType("StatusBar").props.style, "light");
  assert.equal(rendered.root.findAllByType("View")[0].props.style.backgroundColor, "#050208");
  /* TWO layers: the base plate and the rotating annulus. */
  assert.equal(rendered.root.findAllByType("Image").length, 2);
  const orbitImage = h.image(rendered, "orbit");
  assert.ok(orbitImage, "the orbit layer is mounted again");
  /* The reveal waits for BOTH, so half a scene can never be shown. */
  await Renderer.act(async () => image.props.onDisplay()); assert.equal(h.env.ready, 0);
  await Renderer.act(async () => orbitImage.props.onDisplay()); assert.equal(h.env.ready, 0);
  await Renderer.act(async () => h.onLayout(rendered)); assert.equal(h.env.ready, 1);
  await Renderer.act(async () => h.onLayout(rendered)); assert.equal(h.env.ready, 1);
  /* ONE timing, not a canvas-wide sweep: the turn is a single `withRepeat` on one
     transform. A second timing here would mean something else started animating
     the whole launch scene again. */
  assert.equal(h.env.timings.length, 1, "only the orbit turns");
  assert.equal(h.env.timings[0].config.duration, 64_000, "the measured 64s rate");
 });
});
test("Start covers the complete dark painted pill and prevents duplicate navigation", async () => {
 const h = harness(); await withMounted(h, async rendered => {
  const button = rendered.root.findByType("Pressable");
  const art = geometry.containArtwork(360, 746, 872, 1804);
  const actual = Object.assign({}, ...button.props.style({pressed:false}).flat(Infinity).filter(Boolean));
  const painted = geometry.imageRegion(art, {x:133,y:1476,width:605,height:120});
  assert.ok(actual.left<=painted.left && actual.left+actual.width>=painted.left+painted.width);
  assert.ok(actual.top<=painted.top && actual.top+actual.height>=painted.top+painted.height);
  assert.equal(button.props.accessibilityLabel, "Start");
  await Renderer.act(async()=>{button.props.onPress();button.props.onPress()});
  assert.deepEqual(h.env.replacements,["/signup"]);assert.equal(h.env.onboarded,1);
 });
});
test("failed artwork leaves dark native copy and the Start button usable", async () => {
 const h=harness();await withMounted(h,async rendered=>{
  await Renderer.act(async()=>{h.onLayout(rendered);h.image(rendered,"base").props.onError()});
  assert.equal(h.env.ready,1);assert.equal(rendered.root.findAllByType("Image").length,0);
  assert.ok(rendered.root.findAllByType("Text").some(node=>node.children.includes("Welcome to Whisper")));
  await Renderer.act(async()=>rendered.root.findByType("Pressable").props.onPress());
  assert.deepEqual(h.env.replacements,["/signup"]);
 });
});
test("a silent decoder fails open within the bounded deadline",async t=>{
 t.mock.timers.enable({apis:["setTimeout"]});const h=harness();
 await withMounted(h,async rendered=>{await Renderer.act(async()=>h.onLayout(rendered));
  await Renderer.act(async()=>t.mock.timers.tick(2000));assert.equal(h.env.ready,1);
  assert.equal(rendered.root.findAllByType("Image").length,0);
 });
});
test("failed navigation falls back to push and remains retryable",async()=>{
 const h=harness({replaceThrows:true,pushThrows:true});await withMounted(h,async rendered=>{
  const button=rendered.root.findByType("Pressable");await Renderer.act(async()=>button.props.onPress());
  h.env.pushThrows=false;await Renderer.act(async()=>button.props.onPress());
  assert.deepEqual(h.env.pushes,["/signup","/signup"]);
 });
});
