import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as navigation from "../lib/navigation.ts";
const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const frames = new Map(); let frameId = 0;
globalThis.requestAnimationFrame = callback => { const id=++frameId;frames.set(id,callback);return id; };
globalThis.cancelAnimationFrame = id => frames.delete(id);
function frame() { const callbacks=[...frames.values()];frames.clear();for(const callback of callbacks)callback(0); }

function harness() {
  const routes = navigation.TAB_NAMES.map((name) => ({ name, key: `key-${name}` }));
  const calls = [], prevented = new Set();
  let pathname = "/feed";
  const nav = {
    emit: ({ target }) => ({ defaultPrevented: prevented.has(target) }),
    navigate: (name) => calls.push(name),
  };
  function Tabs(props) { return props.tabBar({ state: { routes, index: 0 }, navigation: nav }); }
  Tabs.Screen = () => null;
  const style = new Proxy({}, { get: () => ({}) });
  const colors = new Proxy({}, { get: () => "#111" });
  const { default: Layout } = loadTsx(fileURLToPath(new URL("../app/(tabs)/_layout.tsx", import.meta.url)), {
    "expo-router": { router: { push() {} }, usePathname: () => pathname },
    "expo-router/js-tabs": { Tabs },
    "expo-linear-gradient": { LinearGradient: "LinearGradient" },
    "@react-native-masked-view/masked-view": { __esModule: true, default: "MaskedView" },
    "react-native": { Platform: { OS: "android" }, View: "View", Text: "Text", Pressable: "Pressable", StyleSheet: { create: (value) => value, absoluteFill: {} } },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 0 }) },
    "@/lib/safeBlur": { BlurTargetView: "BlurTarget" },
    "@/components/glass/GlassSurface": { GlassSurface: "GlassSurface" },
    "@/lib/blur": { BLUR_REDUCTION: 1 },
    "@/components/BrandIcon": { BrandIonicons: "Icon" },
    "@/lib/badges": { useBadges: () => ({ unreadMessages: 0, unreadWhispers: 0, unreadAlerts: 0 }) },
    "@/lib/crashGuard": { noteStage() {} },
    "@/constants/routes": { isAppRoute: () => false },
    "@/lib/navigation": navigation,
    "@/components/RouteErrorBoundary": { __esModule: true, default: ({ children }) => children },
    "@/lib/haptics": { vibrate() {} },
    "@/components/Logo": { GhostMark: "Ghost" },
    /* The press target is a native gesture wrapper (RectButton on Android). It
       is a platform boundary, so the dock's own press logic is driven through a
       plain host that keeps its accessible contract. */
    "@/components/navigation/TabPressTarget": {
      TabPressTarget: ({ onPress, label, selected, children }) =>
        React.createElement("TabPressTarget", {
          onPress,
          accessibilityLabel: label,
          accessibilityRole: "tab",
          accessibilityState: { selected },
        }, children),
    },
    "@/lib/theme": { COLORS: colors, GRADIENT_COLORS: ["#000", "#fff"], useStyles: () => style, GLASS: { tint: "dark", tabBar: {} } },
  });
  return { Layout, calls, prevented, setPath: value => {pathname=value;} };
}

const originalError = console.error;
console.error = (...args) => { if (!String(args[0]).includes("react-test-renderer is deprecated")) originalError(...args); };

test("the real dock honors prevented taps, coalesces repeats and dispatches a rapid A → B → A", async () => {
  const h = harness(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Layout)); });
    const press = (label) => view.root.findByProps({ accessibilityLabel: label }).props.onPress();
    h.prevented.add("key-discover");
    await Renderer.act(async () => press("Discover"));
    assert.deepEqual(h.calls, []);
    h.prevented.clear();
    await Renderer.act(async () => { press("Discover"); press("Discover"); press("Home"); });
    assert.deepEqual(h.calls, [], "no destination mounts before press feedback commits");
    await Renderer.act(async () => frame());
    assert.deepEqual(h.calls, [], "returning to the source cancels the intermediate mount");
    await Renderer.act(async () => { press("Inbox"); press("Profile"); });
    assert.equal(view.root.findByProps({accessibilityLabel:"Profile"}).props.accessibilityState.selected,true);
    assert.deepEqual(h.calls, []);
    await Renderer.act(async () => frame());
    assert.deepEqual(h.calls, ["profile"], "only the latest accepted destination mounts");
    h.setPath("/profile");
    await Renderer.act(async () => view.update(React.createElement(h.Layout,{revision:1})));
    h.setPath("/feed");
    await Renderer.act(async () => view.update(React.createElement(h.Layout,{revision:2})));
    assert.equal(view.root.findByProps({accessibilityLabel:"Home"}).props.accessibilityState.selected,true,"external navigation cannot revive stale optimistic highlighting");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("tab decisions are correct across time reversal and after the coalescing window", () => {
  const decide = navigation.shouldNavigateTabPress;
  assert.equal(decide("feed", "feed", { tab: null, at: 0 }, 1000), false);
  assert.equal(decide("feed", "discover", { tab: null, at: 0 }, 1000), true);
  assert.equal(decide("feed", "feed", { tab: "discover", at: 1000 }, 1050), true);
  assert.equal(decide("feed", "discover", { tab: "discover", at: 1000 }, 1050), false);
  assert.equal(decide("feed", "feed", { tab: "discover", at: 1000 }, 2000), false);
  assert.equal(decide("feed", "discover", { tab: "discover", at: 1000 }, 999), true);
});
