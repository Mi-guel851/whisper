import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as edits from "../lib/photoEdit.ts";
import * as filters from "../lib/photoFilters.ts";
const require = createRequire(import.meta.url);
const React = require("react"), Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = (fn) => setImmediate(fn);
const tick = () => new Promise((resolve) => setImmediate(resolve));
const oldError = console.error; console.error = (...args) => { if (!String(args[0]).includes("react-test-renderer is deprecated")) oldError(...args); };
const noop = () => {};

function harness() {
  const state = { manipulations: 0, captures: 0, sent: [] };
  const props = { photo: { uri: "original", width: 4000, height: 3000, mimeType: "image/jpeg", fileName: "photo.jpg" }, caption: "", onChangeCaption: noop, onClose: noop, onSend: (value) => state.sent.push(value) };
  const colors = new Proxy({}, { get: () => "#111" });
  const styles = new Proxy({}, { get: () => ({}) });
  const native = { Platform: { OS: "android", select: (choices) => choices.android ?? choices.default }, View: "View", Text: "Text", TextInput: "TextInput", Pressable: "Pressable", ScrollView: "ScrollView", Modal: "Modal", ActivityIndicator: "ActivityIndicator", Image: { getSize: (_uri, ok) => ok(4000, 3000) }, Keyboard: { addListener: () => ({ remove: noop }), dismiss: noop }, StyleSheet: { create: (v) => v, absoluteFill: {} } };
  const chain = () => { const v = {}; for (const m of ["enabled", "onStart", "onUpdate", "onBegin", "onEnd", "minDistance"]) v[m] = () => v; return v; };
  const gesture = { Pan: chain, Pinch: chain, Rotation: chain, Tap: chain, Simultaneous: chain, Exclusive: chain };
  const Image = "ExpoImage";
  const { PhotoSendPreview } = loadTsx(fileURLToPath(new URL("../components/chat/PhotoSendPreview.tsx", import.meta.url)), {
    "@/components/BrandIcon": { BrandIonicons: "Icon" },
    "@/lib/safeBlur": { BlurView: "BlurView", BlurTargetView: "BlurTargetView" },
    "expo-file-system/legacy": { cacheDirectory: "file:///cache/", deleteAsync: async () => {} },
    "expo-image": { Image },
    "@/components/SpringModal": { SpringModal: "Modal", MotionPresence: ({ children }) => children },
    "expo-image-manipulator": { SaveFormat: { JPEG: "jpeg" }, FlipType: { Horizontal: "horizontal" }, manipulateAsync: async () => { state.manipulations++; return { uri: `rotated-${state.manipulations}`, width: 2048, height: 1536 }; } },
    "react-native": native,
    "react-native-gesture-handler": { Gesture: gesture, GestureDetector: "GestureDetector", GestureHandlerRootView: "GestureRoot", Pressable: "Pressable" },
    "react-native-reanimated": { __esModule: true, default: { View: "AnimatedView" }, useSharedValue: (value) => React.useRef({ value }).current, useAnimatedStyle: (fn) => fn(), runOnJS: (fn) => fn, useReducedMotion: () => false, cancelAnimation: noop, withTiming: (value) => value, withSpring: (value) => value, withRepeat: (value) => value, Easing: { out: (value) => value, cubic: noop, linear: noop, inOut: (value) => value, bezier: () => noop }, interpolate: (value) => value, Extrapolation: { CLAMP: "clamp" } },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    "react-native-svg": { __esModule: true, default: "Svg", Defs: "Defs", FeColorMatrix: "FeColorMatrix", Filter: "Filter", Image: "SvgImage", Line: "Line", Path: "Path" },
    "react-native-view-shot": { captureRef: async () => { state.captures++; return "baked.jpg"; } },
    "@/components/LoadingImage": { ImagePlaceholder: "ImagePlaceholder" },
    "@/components/skeleton/primitives": { SkeletonBox: "SkeletonBox" },
    "@/components/ViewOnceMark": { ViewOnceMark: "ViewOnceMark" },
    "@/lib/chatMedia": { STICKER_PACKS: [], stickerSource: () => null },
    "@/lib/photoEdit": edits, "@/lib/photoFilters": filters,
    "@/lib/prepareEditorImage": { prepareEditorImage: async () => ({ uri: "prepared", width: 2048, height: 1536 }) },
    "@/lib/safeMediaLibrary": { Asset: { create: async () => {} }, requestPermissionsAsync: async () => ({ granted: true }) },
    "@/lib/theme": { COLORS: colors, GLASS: colors, RADIUS: colors, useStyles: () => styles },
  });
  return { state, props, PhotoSendPreview };
}
const label = (view, name) => view.root.findByProps({ accessibilityLabel: name });
const finishPulse = async (view) => {
  const p = view.root.findByType("ImagePlaceholder");
  await Renderer.act(async () => p.props.onComplete(p.props.generation));
};

test("photo editor waits for drawable and pulse before allowing send or crop, including after rotation", async () => {
  const h = harness(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.PhotoSendPreview, h.props)); await tick(); });
    const oldImage = view.root.findByType("ExpoImage");
    const oldDisplay = oldImage.props.onDisplay;
    const oldPulse = view.root.findByType("ImagePlaceholder").props;
    assert.equal(label(view, "Send photo").props.disabled, true);
    assert.equal(label(view, "Crop and rotate").props.disabled, true);
    assert.equal(label(view, "Show filters").props.disabled, true);
    await Renderer.act(async () => oldDisplay());
    assert.equal(label(view, "Send photo").props.disabled, true);
    await finishPulse(view);
    assert.equal(label(view, "Send photo").props.disabled, false);
    assert.equal(view.root.findAllByProps({ accessibilityLabel: "Loading photo" }).length, 0);
    await Renderer.act(async () => label(view, "Crop and rotate").props.onPress());
    await Renderer.act(async () => { label(view, "Rotate photo 90 degrees").props.onPress(); await tick(); });
    assert.equal(h.state.manipulations, 1);
    assert.equal(label(view, "Send photo").props.disabled, true);
    await Renderer.act(async () => { oldDisplay(); oldPulse.onComplete(oldPulse.generation); });
    assert.equal(label(view, "Send photo").props.disabled, true, "late readiness cannot unlock a new photo");
    await Renderer.act(async () => view.root.findByType("ExpoImage").props.onDisplay());
    await finishPulse(view);
    assert.equal(label(view, "Send photo").props.disabled, false);
    await Renderer.act(async () => { label(view, "Send photo").props.onPress(); await tick(); });
    assert.equal(h.state.sent[0].uri, "rotated-1");
    assert.equal(h.state.captures, 0, "an unedited canvas sends the safe file, not a skeleton screenshot");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a filtered photo waits for its new cropped file before baking, with the loading layer outside the capture canvas", async () => {
  const h = harness(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.PhotoSendPreview, h.props)); await tick(); });
    await Renderer.act(async () => view.root.findByType("ExpoImage").props.onDisplay());
    await finishPulse(view);
    await Renderer.act(async () => label(view, "Show filters").props.onPress());
    await Renderer.act(async () => label(view, "Filter Mono").props.onPress());
    await Renderer.act(async () => label(view, "Crop and rotate").props.onPress());
    await Renderer.act(async () => { label(view, "Rotate photo 90 degrees").props.onPress(); await tick(); });
    const overlay = label(view, "Loading photo");
    const canvas = view.root.findAllByType("View").find((node) => node.props.collapsable === false);
    assert.equal(overlay.parent, canvas.parent, "the loading layer must be a sibling, not a descendant, of the capture target");
    assert.equal(label(view, "Send photo").props.disabled, true);
    const probe = view.root.findAllByType("ExpoImage").find((node) => node.props.accessible === false);
    assert.ok(probe, "filtered edit uses a tiny display probe, not an unreliable SVG cache callback");
    await Renderer.act(async () => probe.props.onDisplay());
    await finishPulse(view);
    assert.equal(label(view, "Send photo").props.disabled, false);
    await Renderer.act(async () => { label(view, "Send photo").props.onPress(); await tick(); await tick(); });
    assert.equal(h.state.captures, 1);
    assert.equal(h.state.sent[0].uri, "baked.jpg");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});
