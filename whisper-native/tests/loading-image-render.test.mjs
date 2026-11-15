import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function imageComponent({ reducedMotion = false, manual = false } = {}) {
  const completions = [];
  const reanimated = {
    __esModule: true, default: { View: "AnimatedView" },
    useSharedValue: (value) => React.useRef({ value }).current,
    useReducedMotion: () => reducedMotion,
    useAnimatedStyle: (factory) => factory(),
    runOnJS: (fn) => fn,
    withTiming: (value, config, callback) => ({ value, duration: config.duration, callback }),
    withSequence: (...steps) => {
      const callback = steps.at(-1).callback;
      completions.push(callback);
      if (!manual) setTimeout(() => callback(true), steps.reduce((sum, step) => sum + step.duration, 0));
      return steps.at(-1).value;
    },
    cancelAnimation: () => {},
  };
  const LoadingImage = loadTsx(fileURLToPath(new URL("../components/LoadingImage.tsx", import.meta.url)), {
    "@/components/BrandIcon": { BrandIonicons: "Icon" },
    "@/components/skeleton/primitives": { SkeletonBox: "Skeleton" },
    "expo-image": { Image: "Image" },
    "react-native": { View: "View", StyleSheet: { create: (x) => x, absoluteFill: {} } },
    "react-native-reanimated": reanimated,
    "@/lib/theme": { COLORS: { subtle: "#888" } },
  }).LoadingImage;
  LoadingImage.completions = completions;
  return LoadingImage;
}
const event = { source: { url: "", width: 10, height: 10, mediaType: null }, cacheType: "none" };
const hidden = (view) => view.root.findByType("Image").props.style[1].opacity === 0;
const oldError = console.error;
console.error = (...args) => { if (!String(args[0]).includes("react-test-renderer is deprecated")) oldError(...args); };

test("image stays hidden under the skeleton until decoded and the short placeholder phase finishes", async () => {
  const LoadingImage = imageComponent(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(LoadingImage, { uri: "https://img/a", placeholderMs: 45, cachePolicy: "memory" })); });
    assert.equal(hidden(view), true);
    assert.equal(view.root.findAllByType("Skeleton").length, 1);
    assert.equal(view.root.findByType("Image").props.cachePolicy, "memory");
    await Renderer.act(async () => view.root.findByType("Image").props.onLoad(event));
    assert.equal(hidden(view), true);
    await Renderer.act(async () => view.root.findByType("Image").props.onDisplay());
    await Renderer.act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
    assert.equal(hidden(view), false);
    assert.equal(view.root.findAllByType("Skeleton").length, 0);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("recycled image cells mask old content and ignore late load/error callbacks", async () => {
  const LoadingImage = imageComponent(); let view;
  try {
    const props = (uri) => ({ uri, placeholderMs: 0 });
    await Renderer.act(async () => { view = Renderer.create(React.createElement(LoadingImage, props("a"))); });
    const oldLoad = view.root.findByType("Image").props.onLoad;
    const oldDisplay = view.root.findByType("Image").props.onDisplay;
    await Renderer.act(async () => view.update(React.createElement(LoadingImage, props("b"))));
    await Renderer.act(async () => { oldLoad(event); oldDisplay(); });
    assert.equal(hidden(view), true);
    await Renderer.act(async () => view.root.findByType("Image").props.onLoad(event));
    assert.equal(hidden(view), true, "fetch alone is not proof that the native image is displayed");
    await Renderer.act(async () => view.root.findByType("Image").props.onDisplay());
    assert.equal(hidden(view), false);
    await Renderer.act(async () => view.update(React.createElement(LoadingImage, props("a"))));
    assert.equal(hidden(view), true, "returning to an old URI still waits for its own load");
    await Renderer.act(async () => view.root.findByType("Image").props.onError({ error: "unavailable" }));
    assert.equal(hidden(view), true);
    assert.equal(view.root.findAllByType("Skeleton").length, 0, "failures do not spin forever");
    assert.equal(view.root.findAllByProps({ accessibilityLabel: "Image unavailable" }).length, 1);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("decoded images wait for the animation completion callback, not merely elapsed time", async () => {
  const LoadingImage = imageComponent({ manual: true }); let view, readyCalls = 0;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(LoadingImage, { uri: "a", placeholderMs: 5, onReady: () => { readyCalls++; } })); });
    await Renderer.act(async () => view.root.findByType("Image").props.onLoad(event));
    await Renderer.act(async () => view.root.findByType("Image").props.onDisplay());
    await Renderer.act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    assert.equal(hidden(view), true, "a delayed UI-thread animation must not reveal pixels early");
    assert.equal(readyCalls, 0, "capture-ready is not signalled before the placeholder disappears");
    await Renderer.act(async () => LoadingImage.completions[0](false));
    assert.equal(hidden(view), true, "a cancelled pulse is not complete");
    await Renderer.act(async () => LoadingImage.completions[0](true));
    assert.equal(hidden(view), false);
    assert.equal(readyCalls, 1);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("reduced motion skips animation but still waits for decode", async () => {
  const LoadingImage = imageComponent({ reducedMotion: true }); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(LoadingImage, { uri: "a" })); });
    assert.equal(hidden(view), true);
    assert.equal(LoadingImage.completions.length, 0);
    await Renderer.act(async () => view.root.findByType("Image").props.onLoad(event));
    assert.equal(hidden(view), true);
    await Renderer.act(async () => view.root.findByType("Image").props.onDisplay());
    assert.equal(hidden(view), false);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a recycled cell ignores an old pulse completion", async () => {
  const LoadingImage = imageComponent({ manual: true }); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(LoadingImage, { uri: "a" })); });
    const oldCompletion = LoadingImage.completions[0];
    await Renderer.act(async () => view.update(React.createElement(LoadingImage, { uri: "b" })));
    await Renderer.act(async () => view.root.findByType("Image").props.onLoad(event));
    await Renderer.act(async () => view.root.findByType("Image").props.onDisplay());
    await Renderer.act(async () => oldCompletion(true));
    assert.equal(hidden(view), true);
    await Renderer.act(async () => LoadingImage.completions[1](true));
    assert.equal(hidden(view), false);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("sticker and share captures cannot include the loading placeholder", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const maker = read("../components/chat/MyStickersPanel.tsx");
  const share = read("../components/ShareMessageCard.tsx");
  assert.match(maker, /if \(!cutoutUri \|\| !imageReady \|\| status !== "ready" \|\| saving\) return/);
  assert.match(maker, /<LoadingImage[\s\S]{0,400}onReady=\{\(\) => setImageReady\(true\)\}/);
  assert.match(share, /exportMode \? \(\s*<Image[\s\S]*?\) : \(\s*<LoadingImage/);
});

test("protected photo paths retain their security gate and memory-only cache", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const feed = read("../components/feed/PhotoWhisper.tsx");
  const viewer = read("../components/chat/PhotoViewer.tsx");
  const conversation = read("../app/conversation.tsx");
  assert.match(feed, /showPhoto && protection\.ready[\s\S]{0,180}cachePolicy="memory"/);
  /* The full-screen view-once viewer is stricter than memory-only: `none` means
     expo-image keeps no copy at all once the claim is spent. */
  assert.match(viewer, /protection\.ready[\s\S]{0,180}cachePolicy="none"/);
  assert.match(conversation, /<LoadingImage uri=\{uri\} style=\{styles\.photo\} contentFit="cover" cachePolicy="memory"/);
  const component = read("../components/LoadingImage.tsx");
  assert.doesNotMatch(component, /Image\.prefetch\(/);
});
