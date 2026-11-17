import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const React = require("react"), Renderer = require("react-test-renderer");
const load = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const file = new URL("../components/ChatLaunchSurface.tsx", import.meta.url).pathname;
function fixture() {
  const calls = { nativeHide: 0, complete: 0 };
  const module = load(file, {
    "react-native": { View: "View", ActivityIndicator: "ActivityIndicator", StyleSheet: { create: s => s } },
    "expo-splash-screen": { hideAsync: async () => { calls.nativeHide++; } },
    "@/lib/theme": { COLORS: { background: "#FFFFFF", cyan: "#06B6D4" }, useStyles: make => make() },
    "@/lib/startup": { MAX_SPLASH_MS: 9000, elapsedSinceLaunch: () => 2000 },
  });
  return { ...module, calls, onComplete: () => { calls.complete++; } };
}
test("only valid direct DM routes skip launch artwork; malformed and unrelated links retain normal startup", () => {
  const { isDirectChatRoute: direct } = fixture(), id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  assert.equal(direct(["chat", "[conversationId]"], id), true);
  assert.equal(direct(["conversation"], [id]), true);
  for (const segments of [[], ["index"], ["(tabs)", "feed"], ["call"], ["chat"], ["chat", "other"], ["conversation", "other"]]) assert.equal(direct(segments, id), false);
  for (const bad of [null, undefined, {}, [], "", "javascript:bad", "../settings", id + "/other"]) assert.equal(direct(["conversation"], bad), false);
});
test("a ready chat paints and leaves immediately without waiting for the five-second animation", async () => {
  const f = fixture(); let tree;
  try {
    await Renderer.act(async () => { tree = Renderer.create(React.createElement(f.ChatLaunchSurface, { ready: true, onComplete: f.onComplete })); });
    assert.equal(f.calls.complete, 0, "never hide before a surface paints");
    assert.equal(tree.root.findByType("View").props.style.backgroundColor, "#FFFFFF");
    await Renderer.act(async () => { tree.root.findByType("View").props.onLayout(); });
    assert.equal(f.calls.nativeHide, 1);
    assert.equal(f.calls.complete, 1);
    await Renderer.act(async () => { tree.update(React.createElement(f.ChatLaunchSurface, { ready: true, onComplete: f.onComplete })); tree.root.findByType("View").props.onLayout(); });
    assert.equal(f.calls.complete, 1);
    assert.equal(f.calls.nativeHide, 1);
  } finally { if (tree) await Renderer.act(async () => tree.unmount()); }
});
test("session/theme restoration still gates reveal, but network message loading is not a launch dependency", async () => {
  const f = fixture(); let tree;
  try {
    await Renderer.act(async () => { tree = Renderer.create(React.createElement(f.ChatLaunchSurface, { ready: false, onComplete: f.onComplete })); });
    await Renderer.act(async () => { tree.root.findByType("View").props.onLayout(); });
    assert.equal(f.calls.nativeHide, 1); assert.equal(f.calls.complete, 0);
    await Renderer.act(async () => { tree.update(React.createElement(f.ChatLaunchSurface, { ready: true, onComplete: f.onComplete })); });
    assert.equal(f.calls.complete, 1);
  } finally { if (tree) await Renderer.act(async () => tree.unmount()); }
  const root = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");
  assert.match(root, /directChat=\{directChatLaunch\}/);
  assert.match(root, /<ChatLaunchSurface ready=\{readyToReveal\}/);
  assert.match(root, /const shellReady = sessionReady && themeReady/);
});
test("a stalled launch retains the existing absolute ceiling and cancels its timer on unmount", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(); let tree;
  await Renderer.act(async () => { tree = Renderer.create(React.createElement(f.ChatLaunchSurface, { ready: false, onComplete: f.onComplete })); });
  await Renderer.act(async () => { t.mock.timers.tick(6999); }); assert.equal(f.calls.complete, 0);
  await Renderer.act(async () => { t.mock.timers.tick(1); }); assert.equal(f.calls.complete, 1);
  await Renderer.act(async () => tree.unmount());
  const g = fixture();
  await Renderer.act(async () => { tree = Renderer.create(React.createElement(g.ChatLaunchSurface, { ready: false, onComplete: g.onComplete })); });
  await Renderer.act(async () => tree.unmount());
  t.mock.timers.tick(9000); assert.equal(g.calls.complete, 0); assert.equal(g.calls.nativeHide, 0);
});
