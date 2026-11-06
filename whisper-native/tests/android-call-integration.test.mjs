import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { test } from "node:test";
import * as timing from "../lib/calls/incomingCallChannelCore.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const flush = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function load(path, mocks, exports) {
  let source = stripTypeScriptTypes(read(path));
  source = source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g, (_, binding, name) => {
    if (binding.trim().startsWith("{")) return `const ${binding.replace(/\bas\b/g, ":")} = mocks[${JSON.stringify(name)}];`;
    if (binding.trim().startsWith("* as ")) return `const ${binding.trim().slice(5)} = mocks[${JSON.stringify(name)}];`;
    return `const ${binding} = mocks[${JSON.stringify(name)}]?.default ?? mocks[${JSON.stringify(name)}];`;
  }).replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|class))/g, "");
  source = source.replace(/export\s*\{[\s\S]*?\}\s*from\s*["'][^"']+["'];?/g, "");
  const context = vm.createContext({ mocks, require: name => mocks[name], console: { warn() {} }, __DEV__: false, setTimeout, clearTimeout });
  vm.runInContext(source + `\nglobalThis.api = { ${exports.join(", ")} };`, context, { filename: path });
  return context.api;
}

function plugin(path) {
  const require = createRequire(new URL(`../${path}`, import.meta.url));
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, require: name => name === "expo/config-plugins"
    ? { createRunOncePlugin: fn => fn } : require(name) });
  vm.runInContext(read(path), context, { filename: path });
  return module.exports;
}

function telecom(options = {}) {
  const events = [];
  const listeners = {};
  const module = {
    addEventListener: (name, callback) => { listeners[name] = callback; return { remove() {} }; },
    setup: () => { if (options.throwSetup) throw new Error("native setup refused"); return options.setup ?? Promise.resolve(false); },
    isConnectionServiceAvailable: async () => true,
    hasPhoneAccount: async () => options.account !== false,
    setAvailable: value => events.push(["available", value]),
    displayIncomingCall: id => events.push(["incoming", id]),
    startCall: id => events.push(["outgoing", id]),
    setCurrentCallActive: id => events.push(["active", id]),
    endCall: id => events.push(["end", id]),
  };
  const api = load("lib/calls/callKeep.ts", {
    "react-native": { Platform: { OS: "android" }, NativeModules: { RNCallKeep: {} }, TurboModuleRegistry: { get: () => ({}) } },
    "react-native-callkeep": { default: module },
  }, ["setupCallKeep", "isCallKeepReady", "reportIncomingCall", "reportOutgoingCall", "reportCallAnswered", "reportCallEnded"]);
  return { api, events, listeners };
}

test("self-managed setup returning false still registers a verified phone account", async () => {
  const { api, events } = telecom();
  api.setupCallKeep(); api.reportIncomingCall("one", "Peer", "Peer");
  await flush();
  assert.equal(api.isCallKeepReady(), true);
  assert.deepEqual(events, [["available", true], ["incoming", "one"]]);
});

test("dialing registers once, can become active before setup resolves, and ends once", async () => {
  const setup = deferred(); const { api, events } = telecom({ setup: setup.promise });
  api.reportOutgoingCall("one", "Peer", "Peer");
  api.reportOutgoingCall("one", "Peer", "Peer");
  api.reportCallAnswered("one");
  setup.resolve(false); await flush();
  assert.deepEqual(events, [["available", true], ["outgoing", "one"], ["active", "one"]]);
  api.reportCallEnded("one");
  assert.deepEqual(events.at(-1), ["end", "one"]);
});

test("ending a call during asynchronous setup never presents a ghost call", async () => {
  const setup = deferred(); const { api, events } = telecom({ setup: setup.promise });
  api.reportIncomingCall("ended", "Peer", "Peer"); api.reportCallEnded("ended");
  setup.resolve(false); await flush();
  assert.ok(!events.some(([kind]) => ["incoming", "active", "end"].includes(kind)));
});

test("native-module presence alone is not reported as a usable account", async () => {
  const { api, events } = telecom({ account: false });
  api.reportOutgoingCall("one", "Peer", "Peer"); await flush();
  assert.equal(api.isCallKeepReady(), false);
  assert.equal(events.length, 0);
});

test("a late native connection is retired after hang-up, not reactivated", async () => {
  const { api, events, listeners } = telecom();
  api.reportOutgoingCall("late", "Peer", "Peer"); await flush();
  api.reportCallEnded("late");
  listeners.didReceiveStartCallAction({ callUUID: "late" });
  assert.deepEqual(events.at(-1), ["end", "late"]);
  assert.ok(!events.some(([kind]) => kind === "active"));
});

test("a denied account can be retried after the user enables it", async () => {
  const options = { account: false }; const { api, events } = telecom(options);
  api.reportIncomingCall("denied", "Peer", "Peer"); await flush();
  options.account = true;
  api.reportIncomingCall("allowed", "Peer", "Peer"); await flush();
  assert.equal(api.isCallKeepReady(), true);
  assert.deepEqual(events.at(-1), ["incoming", "allowed"]);
});

test("a synchronous native setup failure can be retried", async () => {
  const options = { throwSetup: true }; const { api, events } = telecom(options);
  api.reportOutgoingCall("failed", "Peer", "Peer"); await flush();
  assert.equal(api.isCallKeepReady(), false);
  options.throwSetup = false;
  api.reportOutgoingCall("retry", "Peer", "Peer"); await flush();
  assert.deepEqual(events.at(-1), ["outgoing", "retry"]);
});

function notifications({ shown = [], schedule = async () => {}, current = () => true, cancelFails = false } = {}) {
  const events = [];
  const api = load("lib/calls/incomingCallChannel.ts", {
    "react-native": { Platform: { OS: "android" }, NativeModules: { WhisperCallService: { prepareIncomingCall: async (id, deadline) => { events.push(["deadline", id, deadline]); return true; } } } },
    "expo-notifications": {
      AndroidImportance: { MAX: 5 }, AndroidNotificationVisibility: { PUBLIC: 1 },
      AndroidAudioUsage: { NOTIFICATION_RINGTONE: 6 }, AndroidAudioContentType: { SONIFICATION: 4 },
      setNotificationChannelAsync: async () => {}, getPresentedNotificationsAsync: async () => shown,
      scheduleNotificationAsync: async request => { events.push(["schedule", request]); await schedule(); return request.identifier; },
      cancelScheduledNotificationAsync: async id => { events.push(["cancel", id]); if (cancelFails) throw new Error("scheduler unavailable"); },
      dismissNotificationAsync: async id => { events.push(["dismiss", id]); },
    },
    "./incomingCallChannelCore": timing,
  }, ["ensureIncomingCallNotification"]);
  const ring = { callId: "call-1", conversationId: "chat", callerName: "Anonymous friend", startedAt: Date.now() - 20000, isCurrent: current };
  return { api, events, ring };
}

test("realtime-only rings post once using the FCM call tag and original deadline", async () => {
  const { api, events, ring } = notifications();
  const first = api.ensureIncomingCallNotification(ring);
  assert.equal(api.ensureIncomingCallNotification(ring), first);
  assert.equal(await first, true);
  const scheduled = events.filter(([kind]) => kind === "schedule");
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0][1].identifier, "call-1");
  assert.equal(scheduled[0][1].trigger.channelId, timing.RINGING_CHANNEL_ID);
  assert.equal(scheduled[0][1].content.sound, "default");
  assert.deepEqual(Array.from(scheduled[0][1].content.vibrate), [0,1000,1000]);
  assert.equal(events.find(([kind]) => kind === "deadline")[2], ring.startedAt + 30000);
});

test("an existing FCM notification is reused without a second ringtone", async () => {
  const { api, events, ring } = notifications({ shown: [{ request: { identifier: "call-1", content: { categoryIdentifier: "whisper-call" }, trigger: { channelId: timing.RINGING_CHANNEL_ID } } }] });
  assert.equal(await api.ensureIncomingCallNotification(ring), true);
  assert.equal(events.length, 0);
});

test("answer/cancel racing local presentation dismisses the late ring", async () => {
  let current = true; const scheduled = deferred();
  const { api, events, ring } = notifications({ schedule: () => scheduled.promise, current: () => current });
  const pending = api.ensureIncomingCallNotification(ring);
  await flush(); current = false; scheduled.resolve();
  assert.equal(await pending, false);
  assert.ok(events.some(([kind]) => kind === "cancel"));
  assert.ok(events.some(([kind]) => kind === "dismiss"));
});

test("a scheduler cancellation failure still dismisses the presented ring", async () => {
  let current = true; const scheduled = deferred();
  const { api, events, ring } = notifications({ schedule: () => scheduled.promise, current: () => current, cancelFails: true });
  const pending = api.ensureIncomingCallNotification(ring);
  await flush(); current = false; scheduled.resolve();
  assert.equal(await pending, false);
  assert.ok(events.some(([kind]) => kind === "dismiss"));
});

test("expired rings never schedule and native ringback uses the call stream", async () => {
  const { api, events, ring } = notifications();
  ring.startedAt = Date.now() - 31000;
  assert.equal(await api.ensureIncomingCallNotification(ring), false);
  assert.equal(events.length, 0);
  const require = createRequire(import.meta.url);
  const source = require("../plugins/callAudioSources.js")("com.whisper.app");
  assert.match(source, /ToneGenerator\(AudioManager.STREAM_VOICE_CALL/);
  assert.match(source, /setVolumeControlStream\(AudioManager.STREAM_VOICE_CALL\)/);
  assert.match(source, /MODE_IN_COMMUNICATION/);
  assert.match(source, /setVolumeControlStream\(previousStream\)/);
  assert.match(source, /audio.mode = previousMode/);
  assert.match(source, /handler.postDelayed\(expiry, duration.toLong\(\)\)/);
  assert.match(source, /previous\?\.release\(\)/);
});

test("outgoing provider registers stable UUID and synchronizes active and terminal states", () => {
  const source = read("components/calls/CallSessionProvider.tsx");
  const marker = source.indexOf("/* KEEP THE OS IN STEP WITH THE SESSION");
  const start = source.indexOf("  useEffect(() => {", marker);
  const end = source.indexOf("\n\n  const hangUp", start);
  const events = [], state = { callUUIDRef: { current: null }, callUUIDKeyRef: { current: null } };
  const context = vm.createContext({ ...state, useEffect: fn => fn(), name: "Peer",
    mintCallUUID: () => "uuid", reportOutgoingCall: id => events.push(["outgoing", id]),
    reportCallAnswered: id => events.push(["active", id]), reportCallEnded: id => events.push(["end", id]) });
  for (const status of ["outgoing", "connecting", "in_call", "idle"]) {
    context.call = { direction: "outgoing", status, conversationId: "chat", callId: "one" };
    vm.runInContext(source.slice(start, end), context);
  }
  assert.deepEqual(events, [["outgoing", "uuid"], ["active", "uuid"], ["end", "uuid"]]);
  assert.equal(state.callUUIDRef.current, null);
});

test("Android dialing never invokes the Expo media-session ringback", () => {
  const events = [];
  const api = load("lib/calls/ringTone.ts", {
    "react-native": { Platform: { OS: "android" } },
    "./callAudio": { startNativeRingback: deadline => { events.push(["native", deadline]); return true; }, stopNativeRingback: () => events.push(["stop"]) },
    "expo-audio": { createAudioPlayer: assert.fail, setAudioModeAsync: assert.fail },
    "@/lib/audioPlayer": { releaseAudioPlayer() {}, waitForAudioPlayerLoad() {} },
    "@/lib/calls/ringbackCore": { createRingbackController: () => ({ start: assert.fail, stop() {} }) },
    "@/lib/calls/incomingCallChannelCore": timing,
  }, ["startRingTone", "stopRingTone"]);
  assert.equal(api.startRingTone(12345), true);
  api.stopRingTone();
  assert.deepEqual(events, [["native", 12345], ["stop"]]);
});

test("native bridge emits audio support and notification deadline upgrades are idempotent", () => {
  const generated = plugin("plugins/withWhisperCallService.js").kotlinSources("com.whisper.app");
  assert.match(generated.module, /LifecycleEventListener/);
  assert.match(generated.module, /WhisperCallAudio.resume\(context.currentActivity\)/);
  assert.match(generated.module, /fun prepareIncomingCall/);
  assert.match(generated.service, /FOREGROUND_SERVICE_TYPE_PHONE_CALL/);
  assert.match(generated.audio, /STREAM_VOICE_CALL/);
  const notifications = plugin("plugins/withWhisperNotifications.js");
  const previous = "    val builder = createBuilder()\n" + notifications.CONTENT_INTENT_PATCHED +
    "\n    applySoundsAndVibrations(content, builder)\n    return builder.build()\n  }";
  const upgraded = notifications.patchExpoNotificationBuilderSource(previous);
  assert.match(upgraded, /WHISPER_LOCAL_RING_DEADLINE/);
  assert.match(upgraded, /minOf\(remainingMs, localRemaining\)/);
  assert.equal(notifications.patchExpoNotificationBuilderSource(upgraded), upgraded);
});
