/** Executable sound state/channel tests against mocked Android and Supabase
 * boundaries. They do not claim real-device notification or audio playback. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import * as core from "../lib/notificationSoundsCore.ts";

const require = createRequire(import.meta.url);
const loadTsx = require("./helpers/load-tsx.cjs");
const plugin = require("../plugins/withWhisperNotifications.js");
const file = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { resolve, promise };
};

function soundHarness(options = {}) {
  const stored = new Map();
  if (options.initial) stored.set("whisper:notification-sounds:v1", JSON.stringify(options.initial));
  const state = {
    stored, calls: [], channels: new Map(), files: new Set(options.files ?? []),
    failRead: false, failWrite: false, failChannel: false, newChannelDefault: false,
    platform: { OS: "android", Version: 35 }, permission: "granted", scheduled: [],
    token: "installation", rpc: options.rpc ?? null, storageWrites: 0,
  };
  const storage = {
    getItem: async (key) => {
      if (state.failRead && key.includes("notification-sounds")) throw new Error("read failed");
      return state.stored.get(key) ?? null;
    },
    setItem: async (key, value) => {
      if (state.failWrite) throw new Error("write failed");
      state.storageWrites++;
      state.stored.set(key, value);
    },
  };
  class Directory { constructor(_base, name) { this.name = name; this.exists = true; } create() {} }
  class File {
    constructor(_directory, name) { this.name = name ?? _directory; }
    get exists() { return state.files.has(this.name); }
    get uri() { return `file:///private/notification-sounds/${this.name}`; }
    get contentUri() { return `content://com.whisper.app.FileSystemFileProvider/expo_files/notification-sounds/${this.name}`; }
    delete() { state.files.delete(this.name); }
    bytes() { return Promise.resolve(new Uint8Array([1])); }
    copy() {}
  }
  const notifications = {
    AndroidImportance: { HIGH: 4, MAX: 5, DEFAULT: 3 },
    AndroidNotificationVisibility: { PRIVATE: 2 },
    AndroidAudioUsage: { NOTIFICATION: 5 },
    AndroidAudioContentType: { SONIFICATION: 4 },
    SchedulableTriggerInputTypes: { TIME_INTERVAL: "timeInterval" },
    getPermissionsAsync: async () => ({ status: state.permission }),
    getNotificationChannelAsync: async (id) => state.channels.get(id) ?? null,
    setNotificationChannelAsync: async (id, shape) => {
      if (state.failChannel) throw new Error("channel failed");
      if (!state.channels.has(id)) {
        state.channels.set(id, {
          ...shape, id,
          sound: state.newChannelDefault ? "default" : shape.sound === null ? null : "custom",
          configuredSound: shape.sound,
        });
      }
      return state.channels.get(id);
    },
    scheduleNotificationAsync: async (request) => { state.scheduled.push(request); return "scheduled"; },
  };
  const supabase = {
    rpc: async (name, args) => {
      state.calls.push({ name, args });
      if (state.rpc) return state.rpc(name, args);
      if (name === "purchase_custom_sound_unlock") return { data: { already_owned: true }, error: null };
      return { data: true, error: null };
    },
    auth: { getSession: async () => ({ data: { session: { user: { id: "user" } } } }) },
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
  };
  const sounds = loadTsx(file("../lib/notificationSounds.ts"), {
    "@react-native-async-storage/async-storage": { __esModule: true, default: storage },
    "expo-file-system": { Directory, File, Paths: { document: "private" } },
    "expo-document-picker": {}, "expo-audio": {}, "expo-notifications": notifications,
    "react-native": { Platform: state.platform }, "./audioPlayer": {},
    "./authTimeout": { withAuthTimeout: (_name, operation) => operation() },
    "./pushToken": { readStoredPushToken: async () => state.token },
    "./supabase": { supabase }, "./coins": { CUSTOM_SOUND_UNLOCK_COST: 20 },
    "./notificationSoundsCore": core,
    __fallback: (request) => request.endsWith(".wav") ? 1 : undefined,
  });
  return { state, sounds, notifications };
}

function pushHarness({ archived = false, failCreate = false } = {}) {
  const state = {
    stamp: archived ? "3:1.2.1" : null, current: new Map(), deleted: new Map(),
    deletions: [], calls: [], failCreate, failStamp: false,
  };
  const configs = core.allSoundChannels();
  const defaults = ["messages", "calls", "friend_requests", "whispers", "feed", "coins", "general"]
    .map((stem) => `${stem}_chime_v3`);
  if (archived) {
    // Model the SDK serializer and Android's undelete behavior: the previous
    // guard deleted valid custom-resource channels, but not silent channels.
    for (const id of defaults) state.deleted.set(id, { id, sound: "custom", configuredSound: "whisper_chime.wav" });
    for (const item of configs) {
      const channel = { id: item.id, sound: item.sound === "silent" ? "default" : "custom", configuredSound: item.resource };
      (item.sound === "silent" ? state.current : state.deleted).set(item.id, channel);
    }
    state.deleted.get("messages_ring_burst_v3").userImportance = "low";
  }
  const storage = {
    getItem: async (key) => key === "whisper:notification-channels-ready" ? state.stamp : null,
    setItem: async (key, value) => { if (state.failStamp) throw Error("no storage"); if (key.includes("channels-ready")) state.stamp = value; },
  };
  const notifications = {
    AndroidImportance: { HIGH: 4, MAX: 5, DEFAULT: 3 }, AndroidNotificationVisibility: { PRIVATE: 2 },
    AndroidAudioUsage: { NOTIFICATION: 5 }, AndroidAudioContentType: { SONIFICATION: 4 },
    setNotificationHandler: () => {}, setNotificationCategoryAsync: async () => {},
    deleteNotificationChannelAsync: async (id) => { state.deletions.push(id); if (state.current.has(id)) state.deleted.set(id, state.current.get(id)); state.current.delete(id); },
    setNotificationChannelAsync: async (id, shape) => {
      state.calls.push({ id, shape });
      if (state.failCreate) throw Error("channel creation failed");
      if (!state.current.has(id)) {
        state.current.set(id, state.deleted.get(id) ?? { id, sound: shape.sound === null ? null : "custom", configuredSound: shape.sound });
        state.deleted.delete(id);
      }
      return state.current.get(id);
    },
    getNotificationChannelAsync: async (id) => state.current.get(id) ?? null,
    getPermissionsAsync: async () => ({ status: "granted" }),
    getDevicePushTokenAsync: async () => ({ data: "token" }),
  };
  const supabase = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { push_notifications: true } }) }) }) }),
    auth: { getSession: async () => ({ data: { session: { user: { id: "user" } } } }) },
    rpc: async () => ({ data: true, error: null }),
  };
  let storedToken = null;
  const push = loadTsx(file("../lib/push.ts"), {
    "./pushRecovery": { enrollPushRecovery: async () => true, deactivatePushRecovery() {} },
    "@react-native-async-storage/async-storage": { __esModule: true, default: storage },
    "expo-constants": { __esModule: true, default: { expoConfig: { version: "1.2.2" } } },
    "expo-device": { isDevice: true }, "expo-notifications": notifications,
    "react-native": { Platform: { OS: "android" } },
    "./activeConversation": { activeConversationId: () => null },
    "./coins": { MISSING_FUNCTION_CODES: new Set() }, "./notificationPolicy": { getMessagePreviewMode: async () => "sender" },
    "./notificationSoundsCore": core,
    "./notificationSounds": { restoreCustomChannelsOnLaunch: async () => {}, syncNotificationSoundsToServer: async () => "synced" },
    "./pushToken": {
      pushTokenOwnerGeneration: () => 0, isCurrentPushTokenOwner: () => true,
      serializePushTokenMutation: (work) => work(), readStoredPushToken: async () => storedToken,
      writeStoredPushToken: async (token) => { storedToken = token; return true; },
    },
    "./supabase": { supabase, authRequest: (_name, work) => work() },
    "@/lib/theme": { COLORS: { cyan: "#22d3ee" } },
  });
  return { state, push, defaults, configs };
}

const custom = (id) => ({ id, name: id, fileName: `${id}.wav`, sizeBytes: 10, durationMs: 1000, importedAt: 1, serverId: `server-${id}` });

test("schema 4 restores previously deleted v3 channels without erasing Android settings", async () => {
  const { state, push, configs, defaults } = pushHarness({ archived: true });
  assert.equal(await push.registerForPushNotifications("user"), "token");
  assert.equal(state.stamp, "4:1.2.2");
  for (const id of [...defaults, ...configs.map((c) => c.id)]) assert.ok(state.current.has(id), id);
  assert.equal(state.current.get("messages_ring_burst_v3").sound, "custom");
  assert.equal(state.current.get("messages_ring_burst_v3").userImportance, "low");
  assert.equal(state.current.get("messages_silent_v3").sound, "default", "immutable old sound is not falsely claimed repaired in place");
  assert.ok(state.deletions.every((id) => !id.endsWith("_v3")), "no server-targeted v3 channel is deleted");
  const calls = state.calls.length;
  assert.equal(await push.registerForPushNotifications("user"), "token");
  assert.equal(state.calls.length, calls, "ready stamp avoids recreating on each launch");
});

test("fresh silent channels receive null, and built-ins retain their raw names", async () => {
  const { state, push, configs } = pushHarness();
  assert.equal(await push.registerForPushNotifications("user"), "token");
  for (const item of configs) {
    const created = state.calls.find(({ id }) => id === item.id);
    assert.equal(created.shape.sound, item.resource, item.id);
    assert.equal(state.current.get(item.id).sound, item.resource === null ? null : "custom");
  }
});

test("failed channel creation never stamps the installation ready", async () => {
  const { state, push } = pushHarness({ failCreate: true });
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await push.registerForPushNotifications("user"), null); }
  finally { console.warn = warn; }
  assert.equal(state.stamp, null);
  state.failCreate = false;
  assert.equal(await push.registerForPushNotifications("user"), "token");
  assert.equal(state.stamp, "4:1.2.2");
});

test("rapid choices persist without losing categories and cannot be reordered by slow RPCs", async () => {
  const started = deferred(), gate = deferred();
  let active = 0, maxActive = 0, first = true;
  const server = {};
  const { sounds, state } = soundHarness({ rpc: async (name, args) => {
    active++; maxActive = Math.max(active, maxActive);
    if (first && name === "set_device_custom_sound_version") { first = false; started.resolve(); await gate.promise; }
    if (name === "set_device_notification_sounds") server.prefs = { ...args.p_sounds };
    if (name === "set_device_custom_sound_version") server.version = args.p_version;
    active--;
    return { data: true, error: null };
  } });
  const firstChoice = sounds.setCategorySound("message", "ring_burst");
  await started.promise;
  const secondChoice = sounds.setCategorySound("message", "send_snap");
  const thirdChoice = sounds.setCategorySound("feed", "silent");
  await Promise.all([firstChoice, secondChoice, thirdChoice]);
  gate.resolve();
  assert.equal(await sounds.syncNotificationSoundsToServer(), "synced");
  assert.deepEqual(server.prefs, { message: "send_snap", feed: "silent" });
  assert.deepEqual(JSON.parse(state.stored.get("whisper:notification-sounds:v1")).prefs, server.prefs);
  assert.equal(maxActive, 1, "full preference/version RPC sequences cannot overlap");
});

test("unreadable or unwritable storage never silently overwrites existing choices", async () => {
  const { sounds, state } = soundHarness({ initial: { prefs: { message: "ring_burst" }, custom: [], customVersion: 0 } });
  const warn = console.warn; console.warn = () => {};
  try {
    state.failRead = true;
    await assert.rejects(sounds.setCategorySound("feed", "silent"), /sound-storage-unavailable/);
    assert.equal(state.storageWrites, 0);
    assert.equal(await sounds.syncNotificationSoundsToServer(), "failed");
    assert.equal(state.calls.length, 0);
    state.failRead = false; state.failWrite = true;
    await assert.rejects(sounds.setCategorySound("feed", "silent"), /sound-storage-unavailable/);
    assert.deepEqual((await sounds.loadNotificationSounds()).prefs, { message: "ring_burst" });
    state.failWrite = false;
    assert.deepEqual((await sounds.setCategorySound("feed", "silent")).prefs, { message: "ring_burst", feed: "silent" });
  } finally { console.warn = warn; }
  await sounds.syncNotificationSoundsToServer();
});

test("missing or failed imported channels advertise version zero and report incomplete sync", async () => {
  const saved = custom("old");
  const initial = { prefs: { message: "custom" }, custom: [saved], customVersion: 8, activeCustomId: saved.id };
  const { sounds, state } = soundHarness({ initial });
  assert.equal(await sounds.syncNotificationSoundsToServer(), "failed");
  assert.equal(state.calls.find(({ name }) => name === "set_device_custom_sound_version").args.p_version, 0);
  state.files.add(saved.fileName);
  state.failChannel = true;
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await sounds.syncNotificationSoundsToServer(), "failed"); }
  finally { console.warn = warn; }
  assert.equal(state.calls.filter(({ name }) => name === "set_device_custom_sound_version").at(-1).args.p_version, 0);
  state.failChannel = false;
  assert.equal(await sounds.syncNotificationSoundsToServer(), "synced");
  assert.equal(state.calls.filter(({ name }) => name === "set_device_custom_sound_version").at(-1).args.p_version, 8);
  assert.ok([...state.channels.values()].every((channel) => channel.configuredSound.startsWith("content://")));
});

test("a new custom channel that fell back to default fails, while an existing system override is respected", async () => {
  const saved = custom("tone");
  const initial = { prefs: {}, custom: [saved], customVersion: 1, activeCustomId: saved.id };
  const { sounds, state } = soundHarness({ initial, files: [saved.fileName] });
  const warn = console.warn; console.warn = () => {};
  try {
    state.newChannelDefault = true;
    assert.equal(await sounds.ensureCustomSoundChannels(initial, saved), false);
    state.newChannelDefault = false;
    // The already-created channel may be a user system choice; do not delete it.
    assert.equal(await sounds.ensureCustomSoundChannels(initial, saved), true);
    assert.equal(state.channels.get("messages_custom_v1").sound, "default");
  } finally { console.warn = warn; }
});

test("failed imported setup retains the prior active file; reselecting a registered file is free and uses a fresh version", async () => {
  const old = custom("old"), newer = custom("new");
  const initial = { prefs: { message: "custom" }, custom: [old, newer], customVersion: 2, activeCustomId: old.id };
  const { sounds, state } = soundHarness({ initial, files: [old.fileName, newer.fileName] });
  const warn = console.warn; console.warn = () => {};
  try {
    state.newChannelDefault = true;
    assert.equal((await sounds.registerImportedSound(newer)).status, "error");
    assert.equal(state.channels.get("messages_custom_v3").sound, "default", "failed creation can leave an immutable default channel");
    assert.equal((await sounds.loadNotificationSounds()).activeCustomId, old.id);
    assert.equal((await sounds.loadNotificationSounds()).customVersion, 2);
    assert.equal((await sounds.loadNotificationSounds()).customVersionCounter, 3);
    state.newChannelDefault = false;
    const result = await sounds.registerImportedSound(newer);
    assert.equal(result.status, "registered");
    assert.equal(result.version, 4, "a failed immutable ID is never reused");
    assert.equal((await sounds.loadNotificationSounds()).activeCustomId, newer.id);
    assert.equal(state.calls.filter(({ name }) => name === "register_custom_notification_sound").length, 0);
    assert.equal(state.calls.filter(({ name }) => name === "set_custom_notification_sound").length, 2);
    assert.equal(await sounds.syncNotificationSoundsToServer(), "synced");
    assert.equal(state.channels.get("messages_custom_v4").sound, "custom");
  } finally { console.warn = warn; }
});

test("a failed version reservation creates no custom channels and cannot replace the active sound", async () => {
  const old = custom("old"), newer = custom("new");
  const initial = { prefs: { message: "custom" }, custom: [old, newer], customVersion: 2, activeCustomId: old.id };
  const { sounds, state } = soundHarness({ initial, files: [old.fileName, newer.fileName] });
  state.failWrite = true;
  const warn = console.warn; console.warn = () => {};
  try { assert.equal((await sounds.registerImportedSound(newer)).status, "error"); }
  finally { console.warn = warn; }
  assert.equal(state.channels.size, 0, "persist the reservation before creating immutable IDs");
  assert.equal((await sounds.loadNotificationSounds()).activeCustomId, old.id);
  assert.equal((await sounds.loadNotificationSounds()).customVersion, 2);
});

test("RPC rejection is reported and does not send a choice ahead of an unconfirmed version", async () => {
  let reply = { data: false, error: null };
  const { sounds, state } = soundHarness({ initial: { prefs: { message: "silent" }, custom: [], customVersion: 0 }, rpc: async () => reply });
  assert.equal(await sounds.syncNotificationSoundsToServer(), "not-registered");
  assert.deepEqual(state.calls.map(({ name }) => name), ["set_device_custom_sound_version"]);
  reply = { data: null, error: { code: "NETWORK" } };
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await sounds.syncNotificationSoundsToServer(), "failed"); }
  finally { console.warn = warn; }
  assert.equal(state.calls.some(({ name }) => name === "set_device_notification_sounds"), false);
  state.token = null;
  assert.equal(await sounds.syncNotificationSoundsToServer(), "not-registered");
});

test("removing the active file resets custom choices and never reuses its channel version", async () => {
  const old = custom("old"), newer = custom("new");
  const initial = { prefs: { message: "custom", feed: "silent" }, custom: [old, newer], customVersion: 5, activeCustomId: old.id };
  const { sounds, state } = soundHarness({ initial, files: [old.fileName, newer.fileName] });
  const next = await sounds.removeImportedSound(old.id);
  assert.deepEqual(next.prefs, { feed: "silent" });
  assert.equal(next.activeCustomId, null);
  assert.equal(next.customVersion, 5);
  assert.equal(state.files.has(old.fileName), false);
  assert.equal(sounds.activeCustomSound(next), null);
  assert.equal(await sounds.syncNotificationSoundsToServer(), "synced");
  assert.equal(state.calls.filter(({ name }) => name === "set_device_custom_sound_version").at(-1).args.p_version, 0);
});

test("account deletion failure does not undo the local removal or become an unhandled rejection", async () => {
  const old = custom("old");
  const initial = { prefs: { message: "custom" }, custom: [old], customVersion: 5, activeCustomId: old.id };
  const { sounds, state } = soundHarness({ initial, files: [old.fileName], rpc: async (name) => {
    if (name === "delete_custom_notification_sound") throw new Error("network");
    return { data: true, error: null };
  } });
  const warn = console.warn; console.warn = () => {};
  try {
    const next = await sounds.removeImportedSound(old.id);
    await sounds.syncNotificationSoundsToServer();
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(next.prefs, {});
    assert.equal(state.files.has(old.fileName), false);
  } finally { console.warn = warn; }
});

test("the local test uses the selected message channel and detects a missing channel", async () => {
  const initial = { prefs: { message: "silent" }, custom: [], customVersion: 0 };
  const { sounds, state, notifications } = soundHarness({ initial });
  assert.equal((await sounds.scheduleTestNotification()).status, "channel-unavailable");
  await notifications.setNotificationChannelAsync("messages_silent_v3", { name: "silent", sound: null });
  const outcome = await sounds.scheduleTestNotification();
  assert.equal(outcome.status, "scheduled");
  assert.equal(state.scheduled.at(-1).trigger.channelId, "messages_silent_v3");
  assert.match(state.scheduled.at(-1).content.body, /not server delivery/);
  state.platform.Version = 25;
  assert.equal((await sounds.scheduleTestNotification()).status, "scheduled");
  assert.equal(state.scheduled.at(-1).content.sound, false);
  state.permission = "denied";
  assert.equal((await sounds.scheduleTestNotification()).status, "permission-denied");
});

test("a missing imported file cannot produce a misleading local sound test", async () => {
  const saved = custom("missing");
  const initial = { prefs: { message: "custom" }, custom: [saved], customVersion: 1, activeCustomId: saved.id };
  const { sounds, state, notifications } = soundHarness({ initial });
  await notifications.setNotificationChannelAsync("messages_custom_v1", { name: "stale", sound: "content://stale" });
  assert.equal((await sounds.scheduleTestNotification()).status, "channel-unavailable");
  assert.equal(state.scheduled.length, 0);
});

test("native sound patches upgrade cleanly and fail closed when SDK anchors move", () => {
  const fs = require("node:fs"), path = require("node:path");
  const sdk = path.dirname(require.resolve("expo-notifications/package.json"));
  const readSdk = (p) => fs.readFileSync(path.join(sdk, p), "utf8");
  const base = readSdk(plugin.BASE_BUILDER_FILE);
  const routed = plugin.patchSoundChannelRouteSource(base);
  assert.equal(plugin.patchSoundChannelRouteSource(routed), routed);
  assert.match(routed, /WhisperSoundChannels\.resolve\(context, requestedChannelId\)/);
  assert.throws(() => plugin.patchSoundChannelRouteSource("changed SDK"), /channel selection moved/);
  const builder = readSdk(plugin.BUILDER_FILE);
  const legacy = plugin.patchLegacySoundSource(builder);
  assert.equal(plugin.patchLegacySoundSource(legacy), legacy);
  assert.match(legacy, /SDK_INT < Build.VERSION_CODES.O && shouldPlaySound\(\)/);
  assert.match(legacy, /!expo\.modules\.notifications\.whisper\.WhisperIncomingCall\.isRingingCall/);
  assert.throws(() => plugin.patchLegacySoundSource("changed SDK"), /sound builder moved/);
  const channel = readSdk(plugin.CHANNEL_MANAGER_FILE);
  const upgrade = plugin.patchChannelManagerSource(channel);
  assert.equal(plugin.patchChannelManagerSource(upgrade), upgrade);
  const start = upgrade.indexOf("    // WHISPER_CHANNEL_SOUND_FROM_FILE");
  const terminator = "    return mSoundResolver.resolve(filename);\n  }";
  const end = upgrade.indexOf(terminator, start) + terminator.length;
  assert.ok(start >= 0 && end > start, "find the exact installed manager patch");
  const oldV2 = upgrade.slice(0, start) + plugin.CHANNEL_SOUND_PATCHED_V2 + upgrade.slice(end);
  assert.equal(plugin.patchChannelManagerSource(oldV2), upgrade, "upgrade an earlier file-only patch in place");
  assert.match(upgrade, /filename\.startsWith\("content:\/\/"\)/);
  assert.match(upgrade, /Settings\.System\.DEFAULT_RINGTONE_URI/);
  assert.match(upgrade, /return mSoundResolver\.resolve\(filename\)/);
});

