import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as freshness from "../lib/freshness.ts";
const require = createRequire(import.meta.url);
const React = require("react"); const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise((yes) => { resolve = yes; }); return { promise, resolve }; };

function harness(candidate) {
  const state = { focused: true, userId: "a", calls: 0 };
  const noop = () => {}, styles = new Proxy({}, { get: () => ({}) }), colors = new Proxy({}, { get: () => "#111" });
  const Component = (name) => function Mock(props) { return React.createElement(name, props, props.children); };
  const query = (table) => {
    let ids = [];
    const q = { then: (yes, no) => Promise.resolve({ data: table === "friends" ? [] : ids.length ? ids.map((id) => ({ id, username: id })) : [], error: null }).then(yes, no) };
    for (const key of ["select", "eq", "neq", "order", "limit"]) q[key] = () => q;
    q.in = (_name, value) => { ids = value; return q; };
    return q;
  };
  const { HomePeopleRail } = loadTsx(fileURLToPath(new URL("../components/home/HomePeopleRail.tsx", import.meta.url)), {
    "expo-router": { useRouter: () => ({ push: noop }), useFocusEffect: (fn) => React.useEffect(() => state.focused ? fn() : undefined, [fn, state.focused]) },
    "react-native": { View: "View", Text: "Text", Pressable: "Pressable", ScrollView: "ScrollView", StyleSheet: { create: (v) => v } },
    "expo-linear-gradient": { LinearGradient: "LinearGradient" }, "@/components/Avatar": { Avatar: Component("Avatar") },
    "@/components/BrandIcon": { BrandIonicons: "Icon" }, "@/components/glass/FrostPanel": { FrostPanel: Component("FrostPanel") },
    "@/components/skeleton/primitives": { SkeletonBox: Component("Skeleton") },
    "@/components/SignInPrompt": { useSignInGate: () => ({ gate: (_message, fn) => fn(), prompt: null }) },
    "@/constants/routes": { ROUTES: {} }, "@/lib/supabase": { supabase: { from: query } },
    "@/lib/friends": { findMatchCandidates: () => { state.calls++; return candidate(state.userId); } },
    "@/lib/identity": { useAnonNames: (ids) => ids.map((id) => id) },
    "@/lib/presence": { presenceManager: { currentIds: () => [], subscribe: () => noop } },
    "@/lib/freshness": freshness, "@/lib/errors": { isMissingSchema: () => false, safeErrorMessage: () => "error" },
    "@/lib/haptics": { vibrate: noop }, "@/lib/session": { useSession: () => ({ userId: state.userId }) },
    "@/lib/theme": { COLORS: colors, GLASS: colors, GRADIENT_COLORS: ["#000", "#fff"], RADIUS: colors, SPACING: colors, useStyles: () => styles },
    "@/lib/toast": { useToast: () => ({ showToast: noop }) },
  });
  return { state, HomePeopleRail };
}
const oldError = console.error; console.error = (...args) => { if (!String(args[0]).includes("react-test-renderer is deprecated")) oldError(...args); };

test("returning to Home keeps the loaded people rail visible without repeated queries", async () => {
  const h = harness(async () => ({ candidates: [{ profile_id: "friend" }] })); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.HomePeopleRail)); await tick(); });
    assert.equal(h.state.calls, 1);
    assert.equal(view.root.findAllByType("Skeleton").length, 0);
    assert.equal(view.root.findAllByType("Pressable").filter(node => node.props.accessibilityLabel === "friend").length, 1);
    h.state.focused = false;
    await Renderer.act(async () => view.update(React.createElement(h.HomePeopleRail)));
    h.state.focused = true;
    await Renderer.act(async () => { view.update(React.createElement(h.HomePeopleRail)); await tick(); });
    assert.equal(h.state.calls, 1);
    assert.equal(view.root.findAllByType("Skeleton").length, 0);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a late people result cannot cross an account switch", async () => {
  const a = deferred(), b = deferred(); const h = harness((id) => id === "a" ? a.promise : b.promise); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.HomePeopleRail)); await tick(); });
    h.state.userId = "b";
    await Renderer.act(async () => { view.update(React.createElement(h.HomePeopleRail)); await tick(); });
    await Renderer.act(async () => { a.resolve({ candidates: [{ profile_id: "old-person" }] }); await tick(); });
    assert.equal(view.root.findAllByType("Pressable").filter(node => node.props.accessibilityLabel === "old-person").length, 0);
    await Renderer.act(async () => { b.resolve({ candidates: [{ profile_id: "new-person" }] }); await tick(); });
    assert.equal(view.root.findAllByType("Pressable").filter(node => node.props.accessibilityLabel === "new-person").length, 1);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});
