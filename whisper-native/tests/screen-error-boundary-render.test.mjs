import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as report from "../lib/screenCrashReport.ts";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function harness(clipboard) {
  const replacements = [];
  const Boundary = loadTsx(fileURLToPath(new URL("../components/RouteErrorBoundary.tsx", import.meta.url)), {
    "expo-router": { router: { replace: (path) => replacements.push(path) } },
    "expo-clipboard": { setStringAsync: clipboard },
    "expo-constants": { expoConfig: { version: "1.2.0" } },
    "react-native": {
      Platform: { OS: "android", Version: 15 },
      Pressable: "Pressable", Text: "Text", View: "View",
      StyleSheet: { create: (styles) => styles },
    },
    "@/lib/errors": { safeErrorMessage: (_error, fallback) => fallback, developerModeEnabled: () => true },
    "@/lib/observeBridge": { reportObserveError: () => {} },
    "@/lib/screenCrashReport": report,
    /* The recovery screen is the web's error screen (2026-11-18): it draws the
       ghost mark over a brand wash with a gradient primary. These are the same
       doubles RN provides in the app, reduced to what the render touches. */
    "expo-linear-gradient": { LinearGradient: "LinearGradient" },
    "@/components/NotificationGhost": { NotificationGhost: "NotificationGhost" },
    "@/components/BrandIcon": { BrandIonicons: "Ionicons" },
    "@/lib/theme": {
      COLORS: {},
      RADIUS: { lg: 12, xl: 20 },
      GLASS: { background: "rgba(18,18,26,0.66)", border: "rgba(255,255,255,0.12)" },
      GRADIENT_COLORS: ["#22D3EE", "#8B5CF6"],
      GRADIENT_START: { x: 0, y: 0.5 },
      GRADIENT_END: { x: 1, y: 0.5 },
      popupShadow: () => ({}),
      /* The boundary subscribes so a crash card cannot wear the previous theme.
         A stub without it fails the test's own mock, not the app. */
      subscribePalette: () => () => {},
    },
  }).default;
  return { Boundary, replacements };
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test("a repeat render crash shows recovery and copies only the filtered diagnostic", async () => {
  const copied = [];
  const { Boundary, replacements } = harness(async (text) => { copied.push(text); return true; });
  let crashing = true;
  function ConversationScreen() {
    if (crashing) throw new TypeError("Cannot read properties of undefined (reading 'secretContent')");
    return React.createElement("View", { testID: "recovered" });
  }
  const originalError = console.error;
  console.error = () => {}; // React and the boundary deliberately log both failures.
  let rendered;
  try {
    await Renderer.act(async () => {
      rendered = Renderer.create(React.createElement(Boundary, { label: "conversation-uuid-secret" }, React.createElement(ConversationScreen)));
    });
    await Renderer.act(async () => { await tick(600); }); // the boundary's bounded silent retries (0ms, then 400ms backoff)
    assert.equal(rendered.root.findAllByType("Pressable").filter(node => node.props.accessibilityLabel === "Try opening this screen again").length, 1);
    const copy = rendered.root.findByProps({ accessibilityLabel: "Copy privacy-filtered error details" });
    await Renderer.act(async () => { copy.props.onPress(); await tick(); });
    assert.equal(copied.length, 1);
    assert.match(copied[0], /Screen: conversation/);
    assert.match(copied[0], /TypeError; Cannot read a property from undefined/);
    assert.match(copied[0], /Conversation/);
    assert.doesNotMatch(copied[0], /secretContent|uuid-secret/);
    assert.equal(rendered.root.findAllByType("Text").some((node) => node.props.children === "Details copied"), true);

    crashing = false;
    await Renderer.act(async () => { rendered.root.findByProps({ accessibilityLabel: "Try opening this screen again" }).props.onPress(); });
    assert.equal(rendered.root.findAllByProps({ testID: "recovered" }).length, 1);
    assert.deepEqual(replacements, []);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});

test("clipboard failures keep the recovery screen usable and navigation still works", async () => {
  const { Boundary, replacements } = harness(async () => { throw new Error("clipboard unavailable"); });
  function Broken() { throw new Error("private server response"); }
  const originalError = console.error;
  console.error = () => {};
  let rendered;
  try {
    await Renderer.act(async () => { rendered = Renderer.create(React.createElement(Boundary, null, React.createElement(Broken))); });
    await Renderer.act(async () => { await tick(600); }); // bounded silent retries exhaust (0ms + 400ms)
    await Renderer.act(async () => {
      rendered.root.findByProps({ accessibilityLabel: "Copy privacy-filtered error details" }).props.onPress();
      await tick();
    });
    assert.equal(rendered.root.findAllByType("Text").some((node) => node.props.children === "Couldn't copy — try again"), true);
    await Renderer.act(async () => { rendered.root.findByProps({ accessibilityLabel: "Go to the home feed" }).props.onPress(); });
    assert.deepEqual(replacements, ["/(tabs)/feed"]);
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    console.error = originalError;
  }
});
