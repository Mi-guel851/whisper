import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as policy from "../lib/observePolicy.ts";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function harness() {
  const state = { focused: true, screenReady: false, loading: true, themeReady: false, phase: "showing", marks: 0 };
  const navigation = { isFocused: () => state.focused };
  const markInteractive = () => { state.marks++; };
  const sdk = { useObserve: () => ({ markInteractive }) };
  const { useObserveScreenReady } = loadTsx(fileURLToPath(new URL("../lib/useObserveScreenReady.ts", import.meta.url)), {
    "expo-router": {
      useNavigation: () => navigation,
      useFocusEffect: (callback) => React.useEffect(() => state.focused ? callback() : undefined, [callback, state.focused]),
    },
    "./observeBridge": { getObserveSdk: () => sdk },
    "./observePolicy": policy,
    "./session": { useSession: () => ({ loading: state.loading }) },
    "./ThemeProvider": { useTheme: () => ({ ready: state.themeReady }) },
    "./startup": { useSplashPhase: () => state.phase },
  });
  function Screen() { useObserveScreenReady(state.screenReady); return React.createElement("Screen"); }
  return { state, Screen };
}

test("route TTI waits for all readiness gates and skips a frame after blur", async () => {
  const h = harness();
  const frames = new Map();
  let next = 0;
  const oldRequest = globalThis.requestAnimationFrame;
  const oldCancel = globalThis.cancelAnimationFrame;
  const oldError = console.error;
  globalThis.requestAnimationFrame = (callback) => { const id = ++next; frames.set(id, callback); return id; };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  console.error = (...args) => {
    if (String(args[0]).includes("react-test-renderer is deprecated")) return;
    oldError(...args);
  };
  const flushFrames = () => {
    for (const [id, callback] of [...frames]) { frames.delete(id); callback(0); }
  };
  let rendered;
  try {
    await Renderer.act(async () => { rendered = Renderer.create(React.createElement(h.Screen)); });
    const update = async (nextState) => {
      Object.assign(h.state, nextState);
      await Renderer.act(async () => { rendered.update(React.createElement(h.Screen)); });
    };
    const assertNoMark = async () => { await Renderer.act(async () => flushFrames()); assert.equal(h.state.marks, 0); };
    await assertNoMark();
    await update({ screenReady: true }); await assertNoMark();
    await update({ loading: false }); await assertNoMark();
    await update({ themeReady: true, phase: "hiding" }); await assertNoMark();
    await update({ phase: "done" });
    assert.equal(frames.size, 1, "readiness schedules a frame rather than marking during render");
    h.state.focused = false; // blur can occur before React has committed it
    await Renderer.act(async () => flushFrames());
    assert.equal(h.state.marks, 0);
    await update({ focused: false });
    await update({ focused: true });
    await Renderer.act(async () => flushFrames());
    assert.equal(h.state.marks, 1);
    await update({ screenReady: false });
    await update({ screenReady: true });
    await Renderer.act(async () => flushFrames());
    assert.equal(h.state.marks, 1, "one mark per mounted screen");
  } finally {
    if (rendered) await Renderer.act(async () => rendered.unmount());
    globalThis.requestAnimationFrame = oldRequest;
    globalThis.cancelAnimationFrame = oldCancel;
    console.error = oldError;
  }
});
