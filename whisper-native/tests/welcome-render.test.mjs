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
    solid: false,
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
    "@/lib/useAuthChrome": { useAuthChrome: () => ({
      solid: true, isLight: false, backgroundTop: "#050508",
      textOnAuth: "#ffffff", subtitleOnAuth: "#ccc", footnoteOnAuth: "#aaa",
      ctaColors: ["#06b6d4", "#8b5cf6"],
    }) },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 48, bottom: 24, left: 0, right: 0 }) },
    "@/components/ui/AuthBackground": { AuthBackground: "AuthBackground" },
    "@react-native-masked-view/masked-view": { __esModule: true, default: "MaskedView" },
    "react-native-svg": { __esModule: true, default: "Svg", Path: "SvgPath" },
    "@/lib/reducedMotion": { useReducedMotion: () => env.reduced },
    "../../assets/brand-mark.png": "ghost-logo",
    "@/components/ui/AuthButton": { AuthButton: (props) => React.createElement("Pressable", props) },
    "@/lib/welcomeFaces": {
      WELCOME_FACES: Array.from({length:9},(_,i)=>`face-${i+1}`),
      WELCOME_FACES_MONO: Array.from({length:9},(_,i)=>`face-${i+1}-mono`),
    },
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

test("start page is the rebuilt artwork as a real page, readiness on layout", async () => {
 const h = harness(); await withMounted(h, async rendered => {
  const images = rendered.root.findAllByType("Image");
  assert.equal(images.length, 10, "9 real portrait tiles + real ghost logo, no flat artwork");
  assert.ok(images.some(node => node.props.source === "ghost-logo"), "real ghost logo centre");
  assert.equal(images.filter(node => String(node.props.source?.uri ?? "").startsWith("face-")).length, 9);
  assert.equal(rendered.root.findByType("StatusBar").props.style, "light");
  assert.equal(rendered.root.findAllByType("View")[0].props.style[1].backgroundColor, "#050508");
  assert.equal(h.env.ready, 0);
  await Renderer.act(async () => h.onLayout(rendered)); assert.equal(h.env.ready, 1);
  await Renderer.act(async () => h.onLayout(rendered)); assert.equal(h.env.ready, 1, "readiness reports once");
  assert.ok(h.env.timings.some(t => t.config?.duration === 64000), "orbit turns once per 64s on the UI thread");
 });
});
test("reduced motion keeps the orbit static", async () => {
 const h = harness({ reduced: true }); await withMounted(h, async rendered => {
  assert.equal(h.env.timings.length, 0, "no orbit animation under reduced motion");
  assert.equal(rendered.root.findAllByType("Image").length, 10);
 });
});
test("Start prevents duplicate navigation", async () => {
 const h = harness(); await withMounted(h, async rendered => {
  const button = rendered.root.findByType("Pressable");
  assert.equal(button.props.accessibilityLabel, "Start");
  await Renderer.act(async()=>{button.props.onPress();button.props.onPress()});
  assert.deepEqual(h.env.replacements,["/signup"]);assert.equal(h.env.onboarded,1);
 });
});
test("failed navigation falls back to push and remains retryable",async()=>{
 const h=harness({replaceThrows:true,pushThrows:true});await withMounted(h,async rendered=>{
  const button=rendered.root.findByType("Pressable");await Renderer.act(async()=>button.props.onPress());
  h.env.pushThrows=false;await Renderer.act(async()=>button.props.onPress());
  assert.deepEqual(h.env.pushes,["/signup","/signup"]);
 });
});
test("dark welcome is Welcome to Whisper with only the Start door", async () => {
 const h = harness(); await withMounted(h, async rendered => {
  assert.ok(rendered.root.findAllByType("Text").some(node => String(node.children).includes("Welcome to Whisper")));
  assert.ok(rendered.root.findAllByType("Text").some(node => String(node.children).includes("Stay Anonymous")));
  assert.equal(rendered.root.findAllByType("View")[0].props.style[1].backgroundColor, "#050508");
  await Renderer.act(async () => h.onLayout(rendered));
  assert.equal(h.env.ready, 1, "splash readiness reports on layout, no artwork wait");
  const button = rendered.root.findByType("Pressable");
  assert.equal(button.props.label, "Start");
  await Renderer.act(async () => { button.props.onPress(); button.props.onPress(); });
  assert.deepEqual(h.env.replacements, ["/signup"]);
  assert.equal(h.env.onboarded, 1);
  assert.ok(h.env.timings.some(t => t.config?.duration === 64000));
 });
});
