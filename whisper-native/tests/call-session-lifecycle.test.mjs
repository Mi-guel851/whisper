import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import * as timing from "../lib/calls/incomingCallChannelCore.ts";

const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const sessionFile = fileURLToPath(new URL("../lib/calls/callSession.ts", import.meta.url));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const tickMicrotasks = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const verifiedRow = (fields = {}) => ({
  status: "ringing", started_at: new Date().toISOString(), conversation_id: "chat",
  caller_id: "peer", callee_id: "me", ...fields,
});

// Execute the actual CallSession singleton, replacing only the network, audio
// and WebRTC boundaries. Timers and the clock are controlled by node:test.
function harness(options = {}) {
  const calls = { rpc: [], broadcast: [], starts: [], stops: 0, dismiss: [], tracks: [], pcs: [], notices: [], sound: false, subscriptions: [], unsubscribes: [] };
  const handlers = new Map();
  let logUpdate = null;
  const signaling = {
    subscribe: (conversationId, identity, cb) => {
      calls.subscriptions.push({ conversationId, identity }); handlers.set(conversationId, cb);
      return () => { calls.unsubscribes.push({ conversationId, identity }); handlers.delete(conversationId); };
    },
    broadcast: async (conversationId, signal) => { calls.broadcast.push({ conversationId, ...signal }); },
  };
  const supabase = {
    rpc: (name, args) => {
      calls.rpc.push({ name, args });
      if (name === "start_call_log" && options.reserve) return options.reserve(args);
      if (name === "start_call_log") return Promise.resolve({ data: { status: "ringing", id: "row-1" }, error: null });
      return Promise.resolve({ data: null, error: null });
    },
    from: () => {
      const chain = {
        select() { return this; }, eq() { return this; }, insert() { return this; }, update() { return this; },
        maybeSingle: () => options.getRow ? options.getRow() : Promise.resolve({ data: verifiedRow() }),
        then: (yes, no) => Promise.resolve({ data: [], error: null }).then(yes, no),
      };
      return chain;
    },
    channel: () => {
      const channel = { on(_kind, _filter, callback) { logUpdate = callback; return this; }, subscribe() { return this; } };
      return channel;
    },
    removeChannel: () => {},
  };
  class FakeStream {
    constructor() {
      const track = { enabled: true, stops: 0, stop() { this.stops++; } };
      calls.tracks.push(track); this.track = track;
    }
    getTracks() { return [this.track]; }
    getAudioTracks() { return [this.track]; }
    toURL() { return "stream://test"; }
  }
  class FakePeerConnection {
    constructor() {
      this.signalingState = "have-local-offer";
      this.connectionState = "new";
      this.iceConnectionState = "new";
      this.localDescription = null;
      this.remoteDescription = null;
      calls.pcs.push(this);
    }
    addTrack() {}
    async createOffer() { return { type: "offer", sdp: "offer-sdp" }; }
    async createAnswer() { return { type: "answer", sdp: "answer-sdp" }; }
    async setLocalDescription(description) { this.localDescription = description; }
    async setRemoteDescription(description) {
      if (options.remoteDescription) await options.remoteDescription(description);
      this.remoteDescription = description;
      this.signalingState = "stable";
    }
    async addIceCandidate() {}
    close() { this.closed = true; }
  }
  const noop = () => {};
  const inCall = { start: noop, stop: noop, stopProximitySensor: noop, startProximitySensor: noop, setSpeakerphoneOn: noop, setForceSpeakerphoneOn: noop, vibrate: false };
  const mocks = {
    "react-native": { Platform: { OS: options.platform ?? "android" } },
    "react-native-incall-manager": { __esModule: true, default: inCall },
    "./webrtcStub": { WEBRTC_AVAILABLE: true, MediaStream: FakeStream, RTCPeerConnection: FakePeerConnection, mediaDevices: { getUserMedia: options.getMedia ?? (async () => new FakeStream()) } },
    "./signaling": { callSignaling: signaling },
    "./callPermissions": { ensureCallBluetoothPermission: async () => true },
    "./iceServers": { getIceServers: async () => [{ urls: "turn:relay" }] },
    "./callAudio": { setCallAudioActive: noop, setCallSpeaker: options.setSpeaker ?? (async () => true) },
    "./callKeep": { routeOSCallSpeaker: async () => {} },
    "./ringTone": {
      startRingTone(deadline) { calls.sound = true; calls.starts.push(deadline); return true; },
      stopRingTone() { if (calls.sound) { calls.sound = false; calls.stops++; } },
    },
    "./incomingCallChannel": { dismissIncomingCallNotification: async (id) => { calls.dismiss.push(id); } },
    "./incomingCallChannelCore": timing,
    "@/lib/realtime": { subscriptionTopic: (s) => s },
    "../realtimeDispatch": {
      subscribePostgres: (_binding, callback) => { logUpdate = callback; return () => {}; },
    },
    "@/lib/supabase": { supabase },
  };
  const { callSession } = loadTsx(sessionFile, mocks);
  callSession.onNotice((notice) => calls.notices.push(notice));
  callSession.setIdentity("me");
  return {
    session: callSession, calls,
    signal(event, payload = {}) {
      const handler = handlers.get("chat");
      assert.ok(handler, "a call must own its signaling subscription");
      handler({ event, user_id: "peer", payload }, "chat", "peer");
    },
    logUpdate(status, callId, receivedAt = null) { assert.ok(logUpdate); logUpdate({ eventType: "UPDATE", new: { status, call_id: callId, ringing_received_at: receivedAt }, old: {} }); },
  };
}

const clock = (t) => t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_700_000_000_000 });
const dial = (h) => h.session.startCall({ conversationId: "chat", peerId: "peer" });
const outcomes = (h) => h.calls.rpc.filter((x) => x.name === "end_call_log").map((x) => x.args.p_outcome);
const incoming = (h, extra = {}) => h.session.beginIncomingRing({ conversationId: "chat", callerId: "peer", callId: "call-1", createdAt: Date.now(), ...extra });

test("Calling changes to Ringing only for a receipt for this exact outgoing attempt, and resets for the next call", async (t) => {
  clock(t); const h = harness(); await dial(h);
  const callId = h.session.getSnapshot().callId;
  assert.equal(h.session.getSnapshot().remoteRinging, false);
  h.signal("ringing", { callId: "another-attempt" });
  h.signal("ringing");
  assert.equal(h.session.getSnapshot().remoteRinging, false);
  h.signal("ringing", { callId });
  assert.equal(h.session.getSnapshot().remoteRinging, true);
  h.session.hangUp();
  assert.equal(h.session.getSnapshot().remoteRinging, false);
  await dial(h);
  assert.equal(h.session.getSnapshot().remoteRinging, false);
  h.logUpdate("ringing", callId, new Date().toISOString());
  assert.equal(h.session.getSnapshot().remoteRinging, false);
  h.session.hangUp();
});

test("receipt polling catches delivery before realtime joined and stops after hangup", async (t) => {
  clock(t); let receipt = null;
  const h = harness({ getRow: async () => ({ data: receipt }) });
  await dial(h); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().remoteRinging, false);
  receipt = { call_id: h.session.getSnapshot().callId, status: "ringing", ringing_received_at: new Date().toISOString() };
  t.mock.timers.tick(1500); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().remoteRinging, true);
  h.session.hangUp();
  t.mock.timers.tick(5000); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().status, "idle");
  assert.equal(h.session.getSnapshot().remoteRinging, false);
});

test("an incoming row does not acknowledge presentation before the incoming modal appears", async (t) => {
  clock(t); const h = harness(); await incoming(h);
  assert.equal(h.calls.broadcast.filter(s => s.event === "ringing").length, 0);
  h.session.acknowledgeIncomingPresentation();
  assert.equal(h.calls.broadcast.filter(s => s.event === "ringing" && s.payload.callId === "call-1").length, 1);
  assert.ok(h.calls.rpc.some(r => r.name === "acknowledge_call_ringing" && r.args.p_call_id === "call-1"));
  h.session.hangUp();
  h.session.acknowledgeIncomingPresentation();
  assert.equal(h.calls.broadcast.filter(s => s.event === "ringing").length, 1);
});

test("outgoing ringing ends at 30 seconds and settles missed exactly once", async (t) => {
  clock(t); const h = harness();
  await dial(h);
  assert.equal(h.session.getSnapshot().status, "outgoing");
  assert.equal(h.calls.sound, true);
  assert.equal(h.calls.starts[0], Date.now() + 30_000);
  t.mock.timers.tick(29_999); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().status, "outgoing");
  assert.equal(h.calls.sound, true);
  t.mock.timers.tick(1); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().status, "idle");
  assert.equal(h.calls.sound, false);
  assert.equal(h.calls.stops, 1);
  assert.deepEqual(outcomes(h), ["missed"]);
  assert.ok(h.calls.broadcast.some((s) => s.event === "end"));
  assert.equal(h.calls.tracks[0].stops, 1);
  t.mock.timers.tick(45_000); await tickMicrotasks();
  assert.deepEqual(outcomes(h), ["missed"]);
});

test("user hangup, remote decline/busy/end and terminal database updates all stop ringback", async (t) => {
  clock(t);
  for (const event of ["user", "decline", "busy", "end", "database"]) {
    const h = harness(); await dial(h);
    const callId = h.session.getSnapshot().callId;
    if (event === "user") h.session.hangUp();
    else if (event === "database") h.logUpdate("expired");
    else h.signal(event, { callId });
    assert.equal(h.session.getSnapshot().status, "idle", event);
    assert.equal(h.calls.sound, false, event);
    assert.equal(h.calls.stops, 1, event);
    assert.equal(h.calls.tracks[0].stops, 1, event);
  }
});

test("a terminal log update for an older call in the same conversation leaves the current ring alone", async (t) => {
  clock(t); const h = harness(); await dial(h);
  const currentId = h.session.getSnapshot().callId;
  h.logUpdate("canceled", "older-call");
  assert.equal(h.session.getSnapshot().status, "outgoing");
  assert.equal(h.calls.sound, true);
  h.logUpdate("canceled", currentId);
  assert.equal(h.session.getSnapshot().status, "idle");
  assert.equal(h.calls.sound, false);
});

test("a microphone failure or sign-out while reserving cannot leave or restart ringback", async (t) => {
  clock(t);
  const failed = harness({ getMedia: async () => { throw new Error("permission denied"); } });
  await dial(failed); await tickMicrotasks();
  assert.equal(failed.session.getSnapshot().status, "idle");
  assert.equal(failed.calls.sound, false);
  assert.deepEqual(outcomes(failed), ["failed"]);

  const reservation = deferred();
  const signingOut = harness({ reserve: () => reservation.promise });
  const pending = dial(signingOut);
  signingOut.session.setIdentity(null);
  reservation.resolve({ data: { status: "ringing", id: "row-1" }, error: null });
  await pending; await tickMicrotasks();
  assert.equal(signingOut.session.getSnapshot().status, "idle");
  assert.equal(signingOut.calls.starts.length, 0);
  assert.deepEqual(outcomes(signingOut), ["canceled"]);
});

test("a timely answer stops ringback immediately, even if applying the SDP is slow", async (t) => {
  clock(t); const remote = deferred();
  const h = harness({ remoteDescription: () => remote.promise });
  await dial(h);
  t.mock.timers.tick(29_000);
  h.signal("answer", { callId: h.session.getSnapshot().callId, sdp: "answer-sdp" });
  assert.equal(h.session.getSnapshot().status, "connecting");
  assert.equal(h.calls.sound, false);
  t.mock.timers.tick(1_500); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().status, "connecting");
  assert.ok(!outcomes(h).includes("missed"));
  remote.resolve(); await tickMicrotasks();
  h.session.hangUp();
});

test("resume or a late answer expires the call when the clock passed the deadline during suspension", async (t) => {
  clock(t);
  for (const action of ["resume", "answer"]) {
    const h = harness(); await dial(h);
    const deadline = h.calls.starts[0];
    t.mock.timers.setTime(deadline + 1); // advance wall clock without delivering timers
    if (action === "resume") h.session.checkHealth();
    else h.signal("answer", { callId: h.session.getSnapshot().callId, sdp: "late" });
    assert.equal(h.session.getSnapshot().status, "idle", action);
    assert.equal(h.calls.sound, false, action);
    assert.deepEqual(outcomes(h), ["missed"], action);
  }
});

test("incoming expiry uses the original server timestamp, not the push tap time", async (t) => {
  clock(t);
  const serverStart = Date.now() - 20_000;
  const h = harness({ getRow: async () => ({ data: verifiedRow({ started_at: new Date(serverStart).toISOString() }) }) });
  assert.equal(await incoming(h), true);
  assert.equal(h.session.getSnapshot().status, "incoming");
  t.mock.timers.tick(9_999);
  assert.equal(h.session.getSnapshot().status, "incoming");
  t.mock.timers.tick(1); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().status, "idle");
  assert.ok(h.calls.dismiss.includes("call-1"));
  assert.deepEqual(h.calls.notices, ["Missed call."]);
});

test("stale, already answered and slow-verified notifications cannot resurrect a ring", async (t) => {
  clock(t);
  for (const status of ["answered", "expired", "canceled"]) {
    const h = harness({ getRow: async () => ({ data: verifiedRow({ status }) }) });
    assert.equal(await incoming(h, { rowId: "unread-row" }), false, status);
    assert.equal(h.session.getSnapshot().status, "idle");
  }
  const stale = harness({ getRow: async () => ({ data: verifiedRow({ started_at: new Date(Date.now() - 30_000).toISOString() }) }) });
  assert.equal(await incoming(stale), false);
  assert.ok(stale.calls.dismiss.includes("call-1"));

  const lookup = deferred(); const slow = harness({ getRow: () => lookup.promise });
  const pending = incoming(slow);
  t.mock.timers.setTime(Date.now() + 30_001);
  lookup.resolve({ data: verifiedRow() });
  assert.equal(await pending, false);
  assert.equal(slow.session.getSnapshot().status, "idle");
});

test("incoming known IDs must match the server conversation, caller and recipient", async (t) => {
  clock(t);
  for (const fields of [
    { conversation_id: "other-chat" },
    { caller_id: "other-peer" },
    { callee_id: "another-account" },
    { callee_id: undefined },
  ]) {
    const h = harness({ getRow: async () => ({ data: verifiedRow(fields) }) });
    assert.equal(await incoming(h), false, JSON.stringify(fields));
    assert.equal(h.session.getSnapshot().status, "idle");
  }
});

test("an accepted ring ignores an offer for another call in the same conversation", async (t) => {
  clock(t); const h = harness();
  assert.equal(await incoming(h), true);
  await h.session.accept();
  assert.equal(h.session.getSnapshot().status, "connecting");
  h.signal("offer", { callId: "old-call", sdp: "wrong-offer" });
  await tickMicrotasks();
  assert.equal(h.calls.pcs[0].remoteDescription, null);
  assert.equal(h.calls.broadcast.some((s) => s.event === "answer"), false);
  h.signal("offer", { callId: "call-1", sdp: "right-offer" });
  await tickMicrotasks();
  assert.equal(h.calls.pcs[0].remoteDescription?.sdp, "right-offer");
  assert.ok(h.calls.broadcast.some((s) => s.event === "answer" && s.payload.callId === "call-1"));
  h.session.hangUp();
});

test("account changes invalidate in-flight incoming verification", async (t) => {
  clock(t); const lookup = deferred();
  const h = harness({ getRow: () => lookup.promise });
  const pending = incoming(h);
  h.session.setIdentity(null); h.session.setIdentity("me");
  lookup.resolve({ data: verifiedRow() });
  assert.equal(await pending, false);
  assert.equal(h.session.getSnapshot().status, "idle");
});

test("direct account switches close and reauthorize existing call subscriptions", async (t) => {
  clock(t); const h = harness();
  const detach = h.session.attachThread({ conversationId: "chat", peerId: "peer", enabled: true });
  assert.deepEqual(h.calls.subscriptions.map((entry) => entry.identity), ["me"]);
  h.session.setIdentity("other-account");
  assert.deepEqual(h.calls.unsubscribes.map((entry) => entry.identity), ["me"]);
  assert.deepEqual(h.calls.subscriptions.map((entry) => entry.identity), ["me", "other-account"]);
  detach();
  assert.deepEqual(h.calls.unsubscribes.map((entry) => entry.identity), ["me", "other-account"]);
});

test("a duplicate delivery can shorten but never extend the incoming deadline", async (t) => {
  clock(t); const initial = Date.now(); let startedAt = initial;
  const h = harness({ getRow: async () => ({ data: verifiedRow({ started_at: new Date(startedAt).toISOString() }) }) });
  assert.equal(await incoming(h), true);
  t.mock.timers.tick(5_000);
  startedAt = initial - 10_000;
  assert.equal(await incoming(h), true);
  startedAt = Date.now();
  assert.equal(await incoming(h), true);
  t.mock.timers.tick(14_999); assert.equal(h.session.getSnapshot().status, "incoming");
  t.mock.timers.tick(1); assert.equal(h.session.getSnapshot().status, "idle");
});

test("accept before the deadline wins during slow media setup; a late accept is rejected", async (t) => {
  clock(t); const media = deferred();
  const timely = harness({ getMedia: () => media.promise });
  assert.equal(await incoming(timely), true);
  t.mock.timers.tick(29_000);
  const accepting = timely.session.accept(); await tickMicrotasks();
  t.mock.timers.tick(1_500);
  assert.equal(timely.session.getSnapshot().status, "incoming");
  assert.ok(!timely.calls.notices.includes("Missed call."));
  timely.session.hangUp(); media.resolve(null); await accepting;

  const late = harness(); assert.equal(await incoming(late), true);
  t.mock.timers.setTime(Date.now() + 30_001);
  await late.session.accept();
  assert.equal(late.session.getSnapshot().status, "idle");
  assert.equal(late.calls.pcs.length, 0);
  assert.ok(late.calls.dismiss.includes("call-1"));
});



test("speaker state waits for confirmed native routing and rolls back a refusal", async (t) => {
  clock(t); let pendingRoute = null;
  const h = harness({ setSpeaker: async () => pendingRoute ? pendingRoute.promise : true });
  await dial(h); assert.equal(h.session.getSnapshot().speakerOn, false);
  pendingRoute = deferred(); const switching = h.session.toggleSpeaker(); await tickMicrotasks();
  assert.equal(h.session.getSnapshot().speakerOn, false);
  pendingRoute.resolve(true); await switching; assert.equal(h.session.getSnapshot().speakerOn, true);
  pendingRoute = deferred(); const refused = h.session.toggleSpeaker(); await tickMicrotasks();
  pendingRoute.resolve(false); await refused; assert.equal(h.session.getSnapshot().speakerOn, true);
  assert.ok(h.calls.notices.some(value => value.includes("Couldn't change the call audio")));
  h.session.hangUp();
});
test("late speaker confirmation cannot change a call that has already ended", async (t) => {
  clock(t); let pendingRoute = null;
  const h = harness({ setSpeaker: async () => pendingRoute ? pendingRoute.promise : true });
  await dial(h); pendingRoute = deferred(); const switching = h.session.toggleSpeaker(); await tickMicrotasks();
  h.session.hangUp(); pendingRoute.resolve(true); await switching;
  assert.equal(h.session.getSnapshot().status, "idle"); assert.equal(h.session.getSnapshot().speakerOn, false);
});
