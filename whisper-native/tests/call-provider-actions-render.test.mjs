import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import * as timing from "../lib/calls/incomingCallChannelCore.ts";

const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const previousError = console.error;
console.error = (...args) => { if (!String(args[0]).includes("react-test-renderer is deprecated")) previousError(...args); };
const flush = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise((yes) => { resolve = yes; }); return { promise, resolve }; };

function harness({ userId = "me", pending = null, rows = [] } = {}) {
  const state = { userId, pending, rows, takes: 0, accepts: 0, declines: 0, cancellations: [], attempts: [], live: null, updates: [], changes: {} };
  const listeners = new Set();
  let snapshot = { status: "idle", direction: null, conversationId: null, peerId: null, callId: null, peerName: null, peerAvatar: null, startedAt: null, muted: false, minimized: false, speakerOn: false, speakerSupported: true, remoteStreamUrl: null };
  const publish = (next) => { snapshot = { ...snapshot, ...next }; for (const listener of listeners) listener(); };
  const noop = () => {};
  const session = {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => snapshot,
    setIdentity: noop, onNotice: () => noop, checkHealth: noop, forceClearPhantom: async () => {},
    beginIncomingRing(ring) {
      const result = deferred(); state.attempts.push({ ring, result });
      return result.promise.then((value) => {
        if (value === true) publish({ status: "incoming", conversationId: ring.conversationId, callId: ring.callId, peerId: ring.callerId });
        if (value && typeof value === "object") publish(value);
        return Boolean(value);
      });
    },
    accept: async () => { state.accepts++; },
    decline: () => { state.declines++; publish({ status: "idle" }); },
    hangUp: noop, toggleMute: noop, toggleSpeaker: noop, setMinimized: noop,
    cancelRing(id) { state.cancellations.push(id); if (snapshot.status === "incoming" && (!id || snapshot.callId === id)) publish({ status: "idle" }); },
  };
  const supabase = {
    from: () => {
      const chain = {
        select() { return this; }, eq() { return this; }, gte() { return this; }, order() { return this; }, limit() { return this; },
        update(value) { state.updates.push(value); return this; },
        then: (yes, no) => Promise.resolve({ data: state.rows, error: null }).then(yes, no),
      };
      return chain;
    },
    channel: () => { const c = { on(_kind, filter, callback) { state.changes[filter.event] = callback; return this; }, subscribe() { return this; } }; return c; },
    removeChannel: noop,
  };
  const component = (name) => function Mock(props) { return React.createElement(name, props, props.children); };
  const mocks = {
    "expo-router": { router: { push: noop }, usePathname: () => "/" },
    "react-native": { AppState: { addEventListener: () => ({ remove: noop }) }, BackHandler: { addEventListener: () => ({ remove: noop }) }, Modal: "Modal", View: "View", Platform: { OS: "android" }, StyleSheet: { create: (v) => v } },
    "@/lib/realtime": { subscriptionTopic: (s) => s }, "@/lib/supabase": { supabase },
    "@/lib/realtimeDispatch": {
      subscribePostgres: (_binding, callback) => {
        for (const eventType of ["INSERT", "UPDATE", "DELETE"]) {
          state.changes[eventType] = (payload) => callback({ eventType, old: {}, ...payload });
        }
        return () => {};
      },
    },
    "@/lib/calls/callSession": { callSession: session },
    "@/lib/calls/pendingRing": {
      subscribeIncomingCallRings: (cb) => { state.live = cb; return () => { state.live = null; }; },
      takePendingRing: async (options) => {
        state.takes++; state.takeOptions = options;
        const item = state.pending; state.pending = null; return item;
      },
    },
    "@/lib/identity": { generatedAvatarUrl: () => "", useAnonName: () => "Anonymous" },
    "@/lib/session": { useSession: () => ({ userId: state.userId }) },
    "@/lib/observeBridge": { recordObserveEvent: noop }, "@/lib/toast": { useToast: () => ({ showToast: noop }) },
    "@/lib/calls/webrtcStub": { WEBRTC_AVAILABLE: false, RTCView: null },
    "@/lib/calls/callKeep": { mintCallUUID: () => "test-call-uuid", reportIncomingCall: noop, reportOutgoingCall: noop, reportCallAnswered: noop, reportCallEnded: noop, subscribeCallKeepActions: () => noop },
    "@/lib/calls/callForeground": { stopCallForeground: noop, syncCallForeground: noop, subscribeCallNotificationActions: () => noop, reportNativeCallState: noop, getNativeCallState: async () => null },
    "@/lib/calls/callStatusCopy": { callStatusCopy: () => "" },
    "@/lib/calls/callSurfacePolicy": { callSurfaceFor: () => ({ kind: "none" }), shouldMinimizeOnRouteChange: () => false },
    "@/lib/calls/incomingCallChannel": { wasIncomingCallStopped: async () => false, ensureIncomingCallChannel: async () => true, ensureIncomingCallNotification: async () => true },
    "@/lib/calls/incomingCallChannelCore": timing,
    "./InCallSheet": { __esModule: true, default: component("Sheet") },
    "./InCallPill": { __esModule: true, default: component("Pill") },
  };
  const Provider = loadTsx(fileURLToPath(new URL("../components/calls/CallSessionProvider.tsx", import.meta.url)), mocks).default;
  return { state, Provider, publish };
}
const push = { conversationId: "chat", callerId: "peer", callId: "call-1", callerName: null, callerAvatar: null };

test("notification Answer uses an already-verified live ring without another network lookup", async (t) => {
  const h = harness(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Provider)); await flush(); });
    await Renderer.act(async () => { h.publish({ status: "incoming", conversationId: "chat", callId: "call-1", peerId: "peer" }); });
    await Renderer.act(async () => { h.state.live(push, "accept"); await flush(); });
    assert.equal(h.state.attempts.length, 0, "the live ring already passed call_logs verification");
    assert.equal(h.state.accepts, 1, "Answer is applied immediately to that verified ring");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("notification Answer waits for slow verification rather than firing after 60ms", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_700_000_000_000 });
  const h = harness(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Provider)); await flush(); });
    await Renderer.act(async () => { h.state.live(push, "accept"); await flush(); });
    assert.equal(h.state.attempts.length, 1);
    await Renderer.act(async () => { t.mock.timers.tick(100); await flush(); });
    assert.equal(h.state.accepts, 0);
    await Renderer.act(async () => { h.state.attempts[0].result.resolve(true); await flush(); });
    assert.equal(h.state.accepts, 1);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("cold-start Decline waits for identity and then for verified ring readiness", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_700_000_000_000 });
  const h = harness({ userId: null, pending: { ...push, at: Date.now(), intent: "decline" } }); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Provider)); await flush(); });
    assert.equal(h.state.takes, 0);
    assert.equal(h.state.live, null);
    h.state.userId = "me";
    await Renderer.act(async () => { view.update(React.createElement(h.Provider)); await flush(); });
    assert.equal(h.state.takes, 1);
    assert.equal(h.state.takeOptions.ownerId, "me");
    assert.equal(h.state.takeOptions.canConsume(), true);
    assert.equal(h.state.attempts.length, 1);
    await Renderer.act(async () => { t.mock.timers.tick(200); await flush(); });
    assert.equal(h.state.declines, 0);
    await Renderer.act(async () => { h.state.attempts[0].result.resolve(true); await flush(); });
    assert.equal(h.state.declines, 1);
  } finally {
    if (view) await Renderer.act(async () => view.unmount());
    assert.equal(h.state.takeOptions.canConsume(), false);
  }
});

test("a row retired during verification cannot be reopened by the row or push attempt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_700_000_000_000 });
  const row = { id: "row-1", created_at: new Date().toISOString(), is_read: false, type: "call", metadata: { conversation_id: "chat", caller_id: "peer", call_id: "call-1" } };
  const h = harness({ rows: [row] }); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Provider)); await flush(); });
    assert.equal(h.state.attempts.length, 1);
    await Renderer.act(async () => { h.state.live(push, "accept"); await flush(); });
    assert.equal(h.state.attempts.length, 3, "the push and its row reconciliation may both be in flight");
    await Renderer.act(async () => { h.state.changes.UPDATE({ new: { ...row, is_read: true } }); await flush(); });
    await Renderer.act(async () => { for (const attempt of h.state.attempts) attempt.result.resolve(true); await flush(); });
    assert.equal(h.state.accepts, 0);
    assert.ok(h.state.cancellations.includes("call-1"));
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a stale or different call never receives a queued notification action", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_700_000_000_000 });
  const h = harness(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Provider)); await flush(); });
    await Renderer.act(async () => { h.state.live(push, "accept"); await flush(); });
    await Renderer.act(async () => { h.state.attempts[0].result.resolve(false); await flush(); });
    assert.equal(h.state.accepts, 0);
    await Renderer.act(async () => { h.state.live(push, "decline"); await flush(); });
    await Renderer.act(async () => { h.state.attempts[1].result.resolve({ status: "incoming", conversationId: "another-chat", callId: "other-call" }); await flush(); });
    assert.equal(h.state.declines, 0);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a competing row does not replace the active ring's retirement tracking", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_700_000_000_000 });
  const row = { id: "row-1", created_at: new Date().toISOString(), is_read: false, type: "call", metadata: { conversation_id: "chat", caller_id: "peer", call_id: "call-1" } };
  const competing = { ...row, id: "row-2", metadata: { conversation_id: "other-chat", caller_id: "other-peer", call_id: "call-2" } };
  const h = harness(); let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Provider)); await flush(); });
    await Renderer.act(async () => { h.state.changes.INSERT({ new: row }); await flush(); });
    await Renderer.act(async () => { h.state.attempts[0].result.resolve(true); await flush(); });
    await Renderer.act(async () => { h.state.changes.INSERT({ new: competing }); await flush(); });
    await Renderer.act(async () => { h.state.attempts[1].result.resolve(false); await flush(); });
    await Renderer.act(async () => { h.state.changes.UPDATE({ new: { ...row, is_read: true } }); await flush(); });
    assert.ok(h.state.cancellations.includes("call-1"));
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

